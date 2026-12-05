#!/usr/bin/env node
/**
 * DREADCAM Optional Self-Hostable LAN / Private Relay Helper
 *
 * By default, DREADCAM uses PeerJS public cloud signaling (WebRTC DataChannels)
 * so players can host/join rooms online with a short DREAD-XXXX code with zero
 * server setup.
 *
 * Run this script for LAN / private network signaling health & lightweight
 * HTTP room-directory / WebSocket relay inspection:
 *
 *   node server/relay.mjs
 *
 * Environment variables:
 *   PORT=9000        HTTP/WS port (default: 9000)
 *   HOST=0.0.0.0     Bind address (default: 0.0.0.0)
 *
 * For a full self-hosted PeerJS signaling server on LAN, you can also run:
 *   npx peer --port 9000 --path /dreadcam
 * and configure MultiplayerManager with:
 *   setServerOptions({ host: '<lan-ip>', port: 9000, path: '/dreadcam', secure: false })
 */

import http from 'node:http';
import crypto from 'node:crypto';

const PORT = Number(process.env.PORT || 9000);
const HOST = process.env.HOST || '0.0.0.0';

/** @type {Map<string, Set<import('node:net').Socket>>} */
const rooms = new Map();

function encodeWsText(text) {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x81, len]);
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

function decodeWsFrames(buffer) {
  const messages = [];
  let offset = 0;

  while (offset + 2 <= buffer.length) {
    const firstByte = buffer[offset];
    const secondByte = buffer[offset + 1];
    const opcode = firstByte & 0x0f;
    const masked = (secondByte & 0x80) !== 0;
    let payloadLen = secondByte & 0x7f;
    let headerLen = 2;

    if (payloadLen === 126) {
      if (offset + 4 > buffer.length) break;
      payloadLen = buffer.readUInt16BE(offset + 2);
      headerLen = 4;
    } else if (payloadLen === 127) {
      if (offset + 10 > buffer.length) break;
      payloadLen = Number(buffer.readBigUInt64BE(offset + 2));
      headerLen = 10;
    }

    const maskLen = masked ? 4 : 0;
    const frameLen = headerLen + maskLen + payloadLen;
    if (offset + frameLen > buffer.length) break;

    if (opcode === 0x8) {
      messages.push({ close: true });
    } else if (opcode === 0x1) {
      const payload = Buffer.alloc(payloadLen);
      const dataStart = offset + headerLen + maskLen;
      if (masked) {
        const mask = buffer.subarray(offset + headerLen, offset + headerLen + 4);
        for (let i = 0; i < payloadLen; i++) {
          payload[i] = buffer[dataStart + i] ^ mask[i % 4];
        }
      } else {
        buffer.copy(payload, 0, dataStart, dataStart + payloadLen);
      }
      messages.push({ text: payload.toString('utf8') });
    }

    offset += frameLen;
  }

  return { messages, remaining: buffer.subarray(offset) };
}

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.url === '/health' || req.url === '/') {
    const activeRooms = {};
    for (const [room, sockets] of rooms.entries()) {
      activeRooms[room] = sockets.size;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        service: 'dreadcam-relay',
        status: 'ok',
        rooms: activeRooms,
        peerjsHint: 'For self-hosted PeerJS signaling run: npx peer --port 9000 --path /dreadcam',
      })
    );
    return;
  }
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Not found' }));
});

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.destroy();
    return;
  }

  const acceptKey = crypto
    .createHash('sha1')
    .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest('base64');

  socket.write(
    [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${acceptKey}`,
      '\r\n',
    ].join('\r\n')
  );

  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const room = (url.searchParams.get('room') || 'DEFAULT').toUpperCase().replace(/[^A-Z0-9-]/g, '');

  if (!rooms.has(room)) {
    rooms.set(room, new Set());
  }
  const peers = rooms.get(room);
  peers.add(socket);

  let rxBuffer = Buffer.alloc(0);

  socket.on('data', (chunk) => {
    rxBuffer = Buffer.concat([rxBuffer, chunk]);
    const { messages, remaining } = decodeWsFrames(rxBuffer);
    rxBuffer = remaining;

    for (const msg of messages) {
      if (msg.close) {
        socket.end();
        return;
      }
      if (msg.text !== undefined) {
        const frame = encodeWsText(msg.text);
        for (const peer of peers) {
          if (peer !== socket && !peer.destroyed) {
            peer.write(frame);
          }
        }
      }
    }
  });

  const cleanup = () => {
    peers.delete(socket);
    if (peers.size === 0) {
      rooms.delete(room);
    }
  };

  socket.on('close', cleanup);
  socket.on('error', cleanup);
});

server.listen(PORT, HOST, () => {
  console.log(`[DREADCAM RELAY] Listening on http://${HOST}:${PORT}`);
  console.log(`[DREADCAM RELAY] Health check: http://localhost:${PORT}/health`);
  console.log(`[DREADCAM RELAY] WebSocket room relay: ws://localhost:${PORT}/?room=DREAD-7K4P`);
  console.log(`[DREADCAM RELAY] Self-hosted PeerJS tip: npx peer --port ${PORT} --path /dreadcam`);
});
