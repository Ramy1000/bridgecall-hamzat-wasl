'use strict';

const crypto = require('node:crypto');

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_FRAME_BYTES = 10 * 1024 * 1024;
const MAX_BUFFER_BYTES = 10 * 1024 * 1024;

function encodeTextFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function encodeControlFrame(opcode, payload = Buffer.alloc(0)) {
  const safePayload = payload.length > 125 ? payload.subarray(0, 125) : payload;
  const header = Buffer.alloc(2);
  header[0] = 0x80 | opcode;
  header[1] = safePayload.length;
  return Buffer.concat([header, safePayload]);
}

function parseFrames(buffer) {
  const frames = [];
  let offset = 0;

  while (offset + 2 <= buffer.length) {
    const first = buffer[offset];
    const second = buffer[offset + 1];
    const opcode = first & 0x0f;
    const masked = (second & 0x80) !== 0;
    let payloadLen = second & 0x7f;
    let headerLen = 2;

    if (payloadLen === 126) {
      if (offset + 4 > buffer.length) break;
      payloadLen = buffer.readUInt16BE(offset + 2);
      headerLen = 4;
    } else if (payloadLen === 127) {
      if (offset + 10 > buffer.length) break;
      const bigLen = buffer.readBigUInt64BE(offset + 2);
      if (bigLen > BigInt(MAX_FRAME_BYTES)) {
        throw new Error('WebSocket frame too large');
      }
      payloadLen = Number(bigLen);
      headerLen = 10;
    }

    const maskLen = masked ? 4 : 0;
    const totalLen = headerLen + maskLen + payloadLen;
    if (offset + totalLen > buffer.length) break;

    let payload = buffer.subarray(offset + headerLen + maskLen, offset + totalLen);
    if (masked) {
      const mask = buffer.subarray(offset + headerLen, offset + headerLen + 4);
      const unmasked = Buffer.alloc(payloadLen);
      for (let i = 0; i < payloadLen; i++) {
        unmasked[i] = payload[i] ^ mask[i % 4];
      }
      payload = unmasked;
    }

    frames.push({ opcode, payload });
    offset += totalLen;
  }

  return { frames, remaining: buffer.subarray(offset) };
}

class BridgeWebSocketHub {
  constructor() {
    this.rooms = new Map(); // roomId -> Set<socketWrapper>
    this.userSockets = new Map(); // userId -> Set<socketWrapper>
  }

  attach(server, { onTwilioMessage, onRoomMessage, onRoomDisconnect, onChatAuth, onChatMessage, onChatDisconnect } = {}) {
    server.on('upgrade', (req, socket) => {
      let reqUrl;
      try {
        reqUrl = new URL(req.url || '/', 'http://localhost');
      } catch {
        socket.destroy();
        return;
      }

      const key = req.headers['sec-websocket-key'];
      const version = req.headers['sec-websocket-version'];
      if (!key || (version && version !== '13')) {
        socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
        socket.destroy();
        return;
      }

      const callMatch = reqUrl.pathname.match(/^\/ws\/calls\/([a-zA-Z0-9_-]+)$/);
      const rtcMatch = reqUrl.pathname.match(/^\/ws\/rooms\/([a-zA-Z0-9_-]+)$/);
      const isTwilioStream = reqUrl.pathname === '/ws/twilio-stream';
      const isChat = reqUrl.pathname === '/ws/chat';
      if (!callMatch && !rtcMatch && !isTwilioStream && !isChat) {
        socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
        socket.destroy();
        return;
      }

      let chatUser = null;
      if (isChat && onChatAuth) {
        const queryToken = reqUrl.searchParams.get('token') || '';
        chatUser = onChatAuth(queryToken);
        if (!chatUser) {
          socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
          socket.destroy();
          return;
        }
      }

      const accept = crypto
        .createHash('sha1')
        .update(key + WS_GUID)
        .digest('base64');

      socket.write(
        [
          'HTTP/1.1 101 Switching Protocols',
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Accept: ${accept}`,
          '\r\n',
        ].join('\r\n')
      );

      const channel = isTwilioStream
        ? 'twilio-stream'
        : rtcMatch
          ? 'webrtc-room'
          : isChat
            ? 'messenger'
            : 'call-captions';
      const roomId = callMatch
        ? callMatch[1]
        : rtcMatch
          ? `rtc:${rtcMatch[1].toUpperCase()}`
          : isChat
            ? `chat:${chatUser ? chatUser.id : 'anon'}`
            : `twilio:${reqUrl.searchParams.get('callId') || 'default'}`;
      const rtcCode = rtcMatch ? rtcMatch[1].toUpperCase() : null;

      const clientIp =
        String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
        socket.remoteAddress ||
        'local';

      let closed = false;
      const client = {
        socket,
        ip: clientIp,
        roomId,
        rtcCode,
        peerId: null,
        userId: chatUser ? chatUser.id : null,
        channel,
        isTwilioStream,
        isChat,
        send(obj) {
          if (closed || socket.destroyed || !socket.writable) return;
          try {
            const str = typeof obj === 'string' ? obj : JSON.stringify(obj);
            socket.write(encodeTextFrame(str));
          } catch {
            closed = true;
          }
        },
        close() {
          if (closed) return;
          closed = true;
          if (!socket.destroyed && socket.writable) {
            try {
              socket.write(encodeControlFrame(0x08));
              socket.end();
            } catch {
              socket.destroy();
            }
          }
        },
      };

      if (!this.rooms.has(roomId)) {
        this.rooms.set(roomId, new Set());
      }
      this.rooms.get(roomId).add(client);

      if (isChat && chatUser) {
        if (!this.userSockets.has(chatUser.id)) {
          this.userSockets.set(chatUser.id, new Set());
        }
        this.userSockets.get(chatUser.id).add(client);
        this.broadcastAllUsers({ type: 'presence', userId: chatUser.id, online: true, ts: new Date().toISOString() }, chatUser.id);
      }

      let buffer = Buffer.alloc(0);
      socket.on('data', (chunk) => {
        if (buffer.length + chunk.length > MAX_BUFFER_BYTES) {
          client.close();
          return;
        }
        buffer = Buffer.concat([buffer, chunk]);
        try {
          const parsed = parseFrames(buffer);
          buffer = parsed.remaining;
          for (const frame of parsed.frames) {
            if (frame.opcode === 0x08) {
              client.close();
              return;
            }
            if (frame.opcode === 0x09) {
              if (!closed && !socket.destroyed && socket.writable) {
                socket.write(encodeControlFrame(0x0a, frame.payload));
              }
              continue;
            }
            if (frame.opcode === 0x01) {
              const text = frame.payload.toString('utf8');
              let msg;
              try {
                msg = JSON.parse(text);
              } catch {
                continue;
              }
              if (msg && msg.type === 'ping') {
                client.send({ type: 'pong', ts: Date.now() });
                continue;
              }
              if (isTwilioStream && onTwilioMessage) {
                onTwilioMessage(msg, client);
              } else if (rtcCode && onRoomMessage) {
                onRoomMessage(rtcCode, msg, client);
              } else if (isChat && chatUser && onChatMessage) {
                onChatMessage(chatUser, msg, client);
              }
            }
          }
        } catch {
          closed = true;
          socket.destroy();
        }
      });

      const cleanup = () => {
        if (closed && !this.rooms.get(roomId)?.has(client)) return;
        closed = true;
        const set = this.rooms.get(roomId);
        if (set) {
          set.delete(client);
          if (set.size === 0) this.rooms.delete(roomId);
        }
        if (isChat && chatUser) {
          const uSet = this.userSockets.get(chatUser.id);
          if (uSet) {
            uSet.delete(client);
            if (uSet.size === 0) {
              this.userSockets.delete(chatUser.id);
              if (onChatDisconnect) onChatDisconnect(chatUser.id);
              this.broadcastAllUsers({ type: 'presence', userId: chatUser.id, online: false, lastSeenAt: new Date().toISOString() }, chatUser.id);
            }
          }
        }
        if (rtcCode && client.peerId && onRoomDisconnect) {
          onRoomDisconnect(rtcCode, client.peerId, client);
        }
      };
      socket.on('close', cleanup);
      socket.on('error', cleanup);

      client.send({
        type: 'connected',
        roomId,
        rtcCode,
        userId: chatUser ? chatUser.id : null,
        channel,
        ts: new Date().toISOString(),
      });
    });
  }

  broadcast(roomId, event, excludeClient = null) {
    const set = this.rooms.get(roomId);
    if (!set) return;
    for (const client of set) {
      if (excludeClient && client === excludeClient) continue;
      client.send(event);
    }
  }

  sendToPeer(roomId, targetPeerId, event) {
    const set = this.rooms.get(roomId);
    if (!set) return false;
    for (const client of set) {
      if (client.peerId === targetPeerId) {
        client.send(event);
        return true;
      }
    }
    return false;
  }

  sendToUser(userId, event) {
    const set = this.userSockets.get(userId);
    if (!set || set.size === 0) return false;
    for (const client of set) {
      client.send(event);
    }
    return true;
  }

  broadcastAllUsers(event, excludeUserId = null) {
    for (const [uid, set] of this.userSockets.entries()) {
      if (excludeUserId && uid === excludeUserId) continue;
      for (const client of set) {
        client.send(event);
      }
    }
  }

  isUserOnline(userId) {
    const set = this.userSockets.get(userId);
    return Boolean(set && set.size > 0);
  }

  clientCount(roomId) {
    const set = this.rooms.get(roomId);
    return set ? set.size : 0;
  }

  closeAll() {
    for (const set of this.rooms.values()) {
      for (const client of set) {
        client.close();
      }
    }
    this.rooms.clear();
    this.userSockets.clear();
  }
}

module.exports = { BridgeWebSocketHub, encodeTextFrame, parseFrames };
