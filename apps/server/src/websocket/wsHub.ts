import crypto from 'node:crypto';
import type http from 'node:http';
import type { Duplex } from 'node:stream';
import type {
  AiCommentaryRecord,
  ChatMessageRecord,
  ScoreOverResponse,
  WsBallDeliveryMessage,
  WsClientMessage,
  WsServerMessage,
} from '@krikbuzz/shared';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { z } from 'zod';
import { allowedOrigins as defaultAllowedOrigins } from '../config/env';
import { logger } from '../config/logger';
import { buildBallDeliveryMessage } from '../services/deliveryReplay.service';
import type { PersistDeliveryResult } from '../services/deliveryPersistence.service';

const DEFAULT_WS_PATH = '/ws';
const DEFAULT_HEARTBEAT_INTERVAL_MS = 30_000;
const DEFAULT_MAX_BUFFERED_BYTES = 1024 * 1024; // 1 MiB slow-consumer cap

const wsSubscribeSchema = z.object({
  type: z.literal('subscribe'),
  matchId: z.string().trim().min(1, 'matchId must be a non-empty string').max(120),
  lastSeq: z.number().int().min(0, 'lastSeq must be a non-negative integer').optional(),
});

const wsUnsubscribeSchema = z.object({
  type: z.literal('unsubscribe'),
  matchId: z.string().trim().min(1, 'matchId must be a non-empty string').max(120),
});

const wsPingSchema = z.object({
  type: z.literal('ping'),
  clientTime: z.number().finite().optional(),
});

export const wsClientMessageSchema: z.ZodType<WsClientMessage> = z.discriminatedUnion(
  'type',
  [wsSubscribeSchema, wsUnsubscribeSchema, wsPingSchema],
);

export type ReplayFetcher = (
  matchId: string,
  lastSeq: number,
) => Promise<WsBallDeliveryMessage[]>;

interface ClientMeta {
  clientId: string;
  isAlive: boolean;
  subscribedMatches: Set<string>;
  preferBallEventType?: boolean;
}

export interface WebSocketHubOptions {
  path?: string;
  heartbeatIntervalMs?: number;
  maxBufferedAmountBytes?: number;
  allowedOrigins?: readonly string[];
  replayFetcher?: ReplayFetcher;
}

export class WebSocketHub {
  private readonly path: string;
  private readonly heartbeatIntervalMs: number;
  private readonly maxBufferedAmountBytes: number;
  private readonly allowedOrigins: readonly string[];
  private replayFetcher?: ReplayFetcher;
  private readonly wss: WebSocketServer;
  private readonly rooms = new Map<string, Set<WebSocket>>();
  private readonly replayingRooms = new Map<
    string,
    Map<WebSocket, WsBallDeliveryMessage[]>
  >();
  private readonly clients = new Map<WebSocket, ClientMeta>();
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private attachedServer: http.Server | null = null;
  private upgradeHandler:
    | ((req: http.IncomingMessage, socket: Duplex, head: Buffer) => void)
    | null = null;
  private isClosed = false;

  constructor(options: WebSocketHubOptions = {}) {
    this.path = options.path ?? DEFAULT_WS_PATH;
    this.heartbeatIntervalMs =
      options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
    this.maxBufferedAmountBytes =
      options.maxBufferedAmountBytes ?? DEFAULT_MAX_BUFFERED_BYTES;
    this.allowedOrigins = options.allowedOrigins ?? defaultAllowedOrigins;
    this.replayFetcher = options.replayFetcher;

    this.wss = new WebSocketServer({ noServer: true });
    this.wss.on('connection', (ws, req) => this.handleConnection(ws, req));
  }

  public setReplayFetcher(fetcher?: ReplayFetcher): void {
    this.replayFetcher = fetcher;
  }

  public attach(server: http.Server): this {
    if (this.attachedServer) {
      throw new Error('WebSocketHub is already attached to an HTTP server');
    }

    this.isClosed = false;
    this.attachedServer = server;

    this.upgradeHandler = (req, socket, head) => {
      if (this.isClosed) {
        socket.destroy();
        return;
      }

      const requestPath = this.extractPathname(req.url);
      if (requestPath !== this.path) {
        socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }

      const originHeader = req.headers.origin;
      if (!this.isOriginAllowed(originHeader)) {
        logger.warn(
          { origin: originHeader, path: requestPath },
          'Rejected WebSocket upgrade from unauthorized origin',
        );
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }

      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.wss.emit('connection', ws, req);
      });
    };

    server.on('upgrade', this.upgradeHandler);
    this.startHeartbeat();
    return this;
  }

  private isOriginAllowed(origin: string | undefined): boolean {
    // Non-browser clients (e.g. CLI tools, health checks) may omit Origin.
    // Browser connections always send Origin and must match allowedOrigins.
    if (!origin) {
      return true;
    }
    return this.allowedOrigins.includes(origin.trim());
  }

  private extractPathname(rawUrl: string | undefined): string {
    try {
      return new URL(rawUrl ?? '/', 'http://localhost').pathname;
    } catch {
      return '';
    }
  }

  private startHeartbeat(): void {
    if (this.heartbeatIntervalMs <= 0) {
      return;
    }

    this.heartbeatTimer = setInterval(() => {
      this.runHeartbeatCheck();
    }, this.heartbeatIntervalMs);
    this.heartbeatTimer.unref();
  }

  /**
   * Checks all connected sockets for heartbeat liveness.
   * Exposed publicly so tests can exercise heartbeat pruning deterministically.
   */
  public runHeartbeatCheck(): void {
    for (const [ws, meta] of this.clients.entries()) {
      if (ws.readyState !== WebSocket.OPEN) {
        this.removeClient(ws);
        continue;
      }

      if (!meta.isAlive) {
        logger.warn(
          { clientId: meta.clientId },
          'Terminating unresponsive WebSocket client (heartbeat missed)',
        );
        this.removeClient(ws);
        ws.terminate();
        continue;
      }

      meta.isAlive = false;
      ws.ping();
    }
  }

  private handleConnection(ws: WebSocket, req?: http.IncomingMessage): void {
    const clientId = crypto.randomUUID();
    const meta: ClientMeta = {
      clientId,
      isAlive: true,
      subscribedMatches: new Set<string>(),
    };
    this.clients.set(ws, meta);

    ws.on('pong', () => {
      const current = this.clients.get(ws);
      if (current) {
        current.isAlive = true;
      }
    });

    ws.on('message', (data) => {
      this.handleRawMessage(ws, data);
    });

    ws.on('close', () => {
      this.removeClient(ws);
    });

    ws.on('error', (err) => {
      logger.warn(
        { clientId, err: err.message },
        'WebSocket client error; cleaning up connection',
      );
      this.removeClient(ws);
    });

    this.sendToClient(ws, {
      type: 'connected',
      clientId,
      serverTime: new Date().toISOString(),
    });

    if (req?.url) {
      try {
        const parsedUrl = new URL(req.url, 'http://localhost');
        const queryMatchId = parsedUrl.searchParams.get('matchId')?.trim();
        const rawSince =
          parsedUrl.searchParams.get('since') ??
          parsedUrl.searchParams.get('lastSeq');

        if (queryMatchId) {
          let lastSeq: number | undefined;
          if (rawSince !== null && rawSince.trim() !== '') {
            const parsedSince = Number(rawSince);
            if (!Number.isInteger(parsedSince) || parsedSince < 0) {
              this.sendToClient(ws, {
                type: 'error',
                code: 'INVALID_MESSAGE',
                message: 'since query parameter must be a non-negative integer',
              });
              return;
            }
            lastSeq = parsedSince;
          }

          meta.preferBallEventType = true;
          this.subscribeClient(ws, queryMatchId, lastSeq);
        }
      } catch {
        // Ignore malformed query string; client can still subscribe via JSON message.
      }
    }
  }

  private handleRawMessage(ws: WebSocket, raw: RawData): void {
    const text =
      typeof raw === 'string'
        ? raw
        : Array.isArray(raw)
          ? Buffer.concat(raw).toString('utf8')
          : raw instanceof ArrayBuffer
            ? Buffer.from(raw).toString('utf8')
            : raw.toString('utf8');

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(text);
    } catch {
      this.sendToClient(ws, {
        type: 'error',
        code: 'INVALID_JSON',
        message: 'Malformed JSON payload',
      });
      return;
    }

    const validated = wsClientMessageSchema.safeParse(parsedJson);
    if (!validated.success) {
      const details = validated.error.issues
        .map((issue) => `${issue.path.join('.') || 'message'}: ${issue.message}`)
        .join('; ');
      this.sendToClient(ws, {
        type: 'error',
        code: 'INVALID_MESSAGE',
        message: details,
      });
      return;
    }

    const msg = validated.data;
    switch (msg.type) {
      case 'subscribe':
        this.subscribeClient(ws, msg.matchId, msg.lastSeq);
        break;
      case 'unsubscribe':
        this.unsubscribeClient(ws, msg.matchId);
        break;
      case 'ping':
        this.sendToClient(ws, {
          type: 'pong',
          serverTime: new Date().toISOString(),
          ...(msg.clientTime !== undefined ? { clientTime: msg.clientTime } : {}),
        });
        break;
    }
  }

  private addToLiveRoom(ws: WebSocket, matchId: string): void {
    let room = this.rooms.get(matchId);
    if (!room) {
      room = new Set<WebSocket>();
      this.rooms.set(matchId, room);
    }
    room.add(ws);
  }

  private removeFromReplayingRoom(ws: WebSocket, matchId: string): void {
    const replaying = this.replayingRooms.get(matchId);
    if (replaying) {
      replaying.delete(ws);
      if (replaying.size === 0) {
        this.replayingRooms.delete(matchId);
      }
    }
  }

  private subscribeClient(ws: WebSocket, matchId: string, lastSeq?: number): void {
    const meta = this.clients.get(ws);
    if (!meta) {
      return;
    }

    meta.subscribedMatches.add(matchId);

    if (lastSeq === undefined || !this.replayFetcher) {
      this.removeFromReplayingRoom(ws, matchId);
      this.addToLiveRoom(ws, matchId);
      this.sendToClient(ws, {
        type: 'subscribed',
        matchId,
        ...(lastSeq !== undefined ? { lastSeq } : {}),
      });
      return;
    }

    // Place client in the per-match replay buffer while fetching missed balls so
    // concurrent live deliveries are buffered and deduplicated without gaps.
    const existingRoom = this.rooms.get(matchId);
    if (existingRoom) {
      existingRoom.delete(ws);
      if (existingRoom.size === 0) {
        this.rooms.delete(matchId);
      }
    }

    let replaying = this.replayingRooms.get(matchId);
    if (!replaying) {
      replaying = new Map<WebSocket, WsBallDeliveryMessage[]>();
      this.replayingRooms.set(matchId, replaying);
    }
    const buffer: WsBallDeliveryMessage[] = [];
    replaying.set(ws, buffer);

    this.sendToClient(ws, {
      type: 'subscribed',
      matchId,
      lastSeq,
    });

    void this.performReplayHandover(ws, matchId, lastSeq, buffer);
  }

  private async performReplayHandover(
    ws: WebSocket,
    matchId: string,
    lastSeq: number,
    buffer: WsBallDeliveryMessage[],
  ): Promise<void> {
    if (!this.replayFetcher) {
      return;
    }

    try {
      const replayed = await this.replayFetcher(matchId, lastSeq);

      const meta = this.clients.get(ws);
      const replayingMap = this.replayingRooms.get(matchId);
      if (
        this.isClosed ||
        ws.readyState !== WebSocket.OPEN ||
        !meta ||
        !meta.subscribedMatches.has(matchId) ||
        !replayingMap ||
        replayingMap.get(ws) !== buffer
      ) {
        return;
      }

      let highestSeq = lastSeq;
      for (const msg of replayed) {
        if (msg.seq <= highestSeq) {
          continue;
        }
        const outbound = meta.preferBallEventType
          ? ({ ...msg, type: 'ball' } as WsServerMessage)
          : msg;
        if (!this.sendToClient(ws, outbound)) {
          return;
        }
        highestSeq = msg.seq;
      }

      if (
        !this.sendToClient(ws, {
          type: 'replay_complete',
          matchId,
          fromSeq: lastSeq,
          toSeq: highestSeq,
          replayedCount: replayed.length,
        })
      ) {
        return;
      }

      // Drain any live deliveries buffered while the DB replay query was in flight,
      // deduplicating anything already included in the replay snapshot.
      const sortedBuffered = [...buffer].sort((a, b) => a.seq - b.seq);
      for (const bufferedMsg of sortedBuffered) {
        if (bufferedMsg.seq <= highestSeq) {
          continue;
        }
        const outbound = meta.preferBallEventType
          ? ({ ...bufferedMsg, type: 'ball' } as WsServerMessage)
          : bufferedMsg;
        if (!this.sendToClient(ws, outbound)) {
          return;
        }
        highestSeq = bufferedMsg.seq;
      }

      this.removeFromReplayingRoom(ws, matchId);
      this.addToLiveRoom(ws, matchId);
    } catch (err) {
      logger.error(
        {
          matchId,
          lastSeq,
          err: err instanceof Error ? err.message : String(err),
        },
        'Failed to replay missed deliveries for WebSocket subscriber',
      );
      this.removeFromReplayingRoom(ws, matchId);
      if (ws.readyState === WebSocket.OPEN) {
        this.sendToClient(ws, {
          type: 'error',
          code: 'REPLAY_FAILED',
          message: 'Failed to replay missed deliveries',
        });
      }
    }
  }

  private unsubscribeClient(ws: WebSocket, matchId: string): void {
    const meta = this.clients.get(ws);
    if (meta) {
      meta.subscribedMatches.delete(matchId);
    }

    const room = this.rooms.get(matchId);
    if (room) {
      room.delete(ws);
      if (room.size === 0) {
        this.rooms.delete(matchId);
      }
    }

    this.removeFromReplayingRoom(ws, matchId);

    this.sendToClient(ws, {
      type: 'unsubscribed',
      matchId,
    });
  }

  private removeClient(ws: WebSocket): void {
    const meta = this.clients.get(ws);
    if (meta) {
      for (const matchId of meta.subscribedMatches) {
        const room = this.rooms.get(matchId);
        if (room) {
          room.delete(ws);
          if (room.size === 0) {
            this.rooms.delete(matchId);
          }
        }
        this.removeFromReplayingRoom(ws, matchId);
      }
      meta.subscribedMatches.clear();
      this.clients.delete(ws);
    } else {
      for (const [matchId, room] of this.rooms.entries()) {
        room.delete(ws);
        if (room.size === 0) {
          this.rooms.delete(matchId);
        }
      }
      for (const [matchId, replaying] of this.replayingRooms.entries()) {
        replaying.delete(ws);
        if (replaying.size === 0) {
          this.replayingRooms.delete(matchId);
        }
      }
    }
  }

  private sendSerialized(ws: WebSocket, serialized: string): boolean {
    if (ws.readyState !== WebSocket.OPEN) {
      this.removeClient(ws);
      return false;
    }

    if (ws.bufferedAmount > this.maxBufferedAmountBytes) {
      const clientId = this.clients.get(ws)?.clientId;
      logger.warn(
        {
          clientId,
          bufferedAmount: ws.bufferedAmount,
          maxBufferedAmountBytes: this.maxBufferedAmountBytes,
        },
        'Terminating slow-consumer WebSocket client',
      );
      this.removeClient(ws);
      ws.terminate();
      return false;
    }

    ws.send(serialized);
    return true;
  }

  public sendToClient(ws: WebSocket, message: WsServerMessage): boolean {
    return this.sendSerialized(ws, JSON.stringify(message));
  }

  /**
   * Broadcasts a committed ball delivery to all subscribers of that match.
   * Should only be called after the PostgreSQL transaction commits.
   */
  public broadcastBallDelivery(result: PersistDeliveryResult): number {
    const message = buildBallDeliveryMessage(result.ball, result.innings);
    return this.broadcastToMatch(result.ball.matchId, message);
  }

  /**
   * Broadcasts a post-commit over-scoring notification to subscribers of `matchId`.
   * Only emits when `scoredCount > 0` so duplicate scoring attempts never emit.
   */
  public broadcastPredictionOverScored(result: ScoreOverResponse): number {
    if (result.scoredCount <= 0) {
      return 0;
    }

    try {
      return this.broadcastToMatch(result.matchId, {
        type: 'prediction_over_scored',
        matchId: result.matchId,
        inningsNumber: result.inningsNumber,
        overNumber: result.overNumber,
        actualRuns: result.actualRuns,
        actualBucket: result.actualBucket,
        scoredCount: result.scoredCount,
        totalPointsAwarded: result.totalPointsAwarded,
        leaderboardUpdated: true,
      });
    } catch (err) {
      logger.warn(
        {
          matchId: result.matchId,
          err: err instanceof Error ? err.message : String(err),
        },
        'Failed to broadcast prediction_over_scored event',
      );
      return 0;
    }
  }

  /**
   * Broadcasts a newly persisted, approved chat message to subscribers of `matchId`.
   * Never broadcasts non-approved messages or internal moderation metadata.
   */
  public broadcastChatMessage(record: ChatMessageRecord): number {
    if (record.moderationStatus !== 'approved') {
      return 0;
    }

    try {
      return this.broadcastToMatch(record.matchId, {
        type: 'chat_message',
        matchId: record.matchId,
        message: {
          id: record.id,
          matchId: record.matchId,
          userId: record.userId,
          userName: record.userName ?? 'Fan',
          userRole: record.userRole ?? 'fan',
          text: record.text,
          createdAt: record.createdAt,
        },
      });
    } catch (err) {
      logger.warn(
        {
          matchId: record.matchId,
          err: err instanceof Error ? err.message : String(err),
        },
        'Failed to broadcast chat_message event',
      );
      return 0;
    }
  }

  /**
   * Broadcasts asynchronously generated AI ball commentary to subscribers of `matchId`.
   */
  public broadcastBallCommentary(record: AiCommentaryRecord): number {
    try {
      return this.broadcastToMatch(record.matchId, {
        type: 'ball_commentary',
        matchId: record.matchId,
        ballSeq: record.ballSeq,
        commentary: record.commentary,
        createdAt: record.createdAt,
      });
    } catch (err) {
      logger.warn(
        {
          matchId: record.matchId,
          ballSeq: record.ballSeq,
          err: err instanceof Error ? err.message : String(err),
        },
        'Failed to broadcast ball_commentary event',
      );
      return 0;
    }
  }

  /**
   * Serializes a server message once and delivers it to every open client
   * subscribed to `matchId`, buffering `ball_delivery` frames for replaying clients.
   */
  public broadcastToMatch(matchId: string, message: WsServerMessage): number {
    const replaying = this.replayingRooms.get(matchId);
    if (replaying && message.type === 'ball_delivery') {
      for (const buffer of replaying.values()) {
        buffer.push(message);
      }
    }

    const room = this.rooms.get(matchId);
    if (!room || room.size === 0) {
      return 0;
    }

    const serialized = JSON.stringify(message);
    let serializedBall: string | null = null;
    let sentCount = 0;

    for (const ws of Array.from(room)) {
      let payload = serialized;
      if (
        message.type === 'ball_delivery' &&
        this.clients.get(ws)?.preferBallEventType
      ) {
        if (!serializedBall) {
          serializedBall = JSON.stringify({ ...message, type: 'ball' });
        }
        payload = serializedBall;
      }
      if (this.sendSerialized(ws, payload)) {
        sentCount += 1;
      }
    }

    return sentCount;
  }

  public getRoomClientCount(matchId: string): number {
    return this.rooms.get(matchId)?.size ?? 0;
  }

  public getTotalClientCount(): number {
    return this.clients.size;
  }

  public getActiveRoomIds(): string[] {
    return Array.from(this.rooms.keys());
  }

  public async close(): Promise<void> {
    if (this.isClosed) {
      return;
    }
    this.isClosed = true;

    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }

    if (this.attachedServer && this.upgradeHandler) {
      this.attachedServer.off('upgrade', this.upgradeHandler);
      this.attachedServer = null;
      this.upgradeHandler = null;
    }

    for (const ws of Array.from(this.clients.keys())) {
      try {
        if (
          ws.readyState === WebSocket.OPEN ||
          ws.readyState === WebSocket.CONNECTING
        ) {
          ws.close(1001, 'Server shutting down');
        }
      } catch {
        ws.terminate();
      }
    }

    this.rooms.clear();
    this.replayingRooms.clear();
    this.clients.clear();

    await new Promise<void>((resolve) => {
      this.wss.close(() => resolve());
    });
  }
}

export function createWebSocketHub(options?: WebSocketHubOptions): WebSocketHub {
  return new WebSocketHub(options);
}
