/**
 * Shared API contracts and domain types for Krikbuzz Live.
 * Module 02 adds database-backed entity contracts alongside Module 01 health types.
 */

export interface HealthResponse {
  status: 'ok';
}

export interface ApiErrorDetail {
  code: string;
  message: string;
}

export interface ApiErrorResponse {
  error: ApiErrorDetail;
}

export type ApiConnectionStatus = 'checking' | 'connected' | 'disconnected';

export type UserRole = 'fan' | 'admin';

export type MatchStatus = 'scheduled' | 'live' | 'innings_break' | 'completed';

export type PlayerRole = 'batter' | 'bowler' | 'all_rounder' | 'wicket_keeper';

export type ExtraType = 'wide' | 'no_ball' | 'bye' | 'leg_bye';

export type DeliveryKind = 'normal' | ExtraType;

export type BatterRuns = 0 | 1 | 2 | 3 | 4 | 6;

export const ALLOWED_BATTER_RUNS: readonly BatterRuns[] = [0, 1, 2, 3, 4, 6];

export type WicketType =
  | 'bowled'
  | 'caught'
  | 'lbw'
  | 'run_out'
  | 'stumped'
  | 'hit_wicket';

export interface DeliveryInput {
  runsOffBat: number;
  extras: number;
  extraType: ExtraType | null;
  isLegalDelivery?: boolean;
  wicket: boolean;
  wicketType: WicketType | null;
  dismissedPlayer: string | null;
  striker?: string;
  nonStriker?: string;
}

export interface ValidatedDelivery {
  kind: DeliveryKind;
  runsOffBat: BatterRuns;
  extras: number;
  extraType: ExtraType | null;
  totalRuns: number;
  isLegalDelivery: boolean;
  wicket: boolean;
  wicketType: WicketType | null;
  dismissedPlayer: string | null;
}

export interface InningsScoreSummary {
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  completedOvers: number;
  ballsInCurrentOver: number;
  currentRunRate: number;
}

export interface OverAndBallPosition {
  overNumber: number;
  ballNumber: number;
  overs: string;
}

export interface InningsScoringState {
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  extras: number;
  runsOffBat: number;
  overs: string;
  currentRunRate: number;
  inningsCompleted: boolean;
}

export interface InningsScoringOptions {
  maxOvers?: number;
  markCompleted?: boolean;
}

export type PredictionBucket = '0-5' | '6-10' | '11+';

export type PredictionStatus = 'pending' | 'scored';

export type ModerationStatus = 'pending' | 'approved' | 'flagged' | 'blocked';

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  createdAt: string;
  updatedAt: string;
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface AuthResponse {
  token: string;
  user: AuthUser;
}

export interface SignupRequest {
  email: string;
  password: string;
  name: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface MatchRecord {
  id: string;
  title: string;
  status: MatchStatus;
  currentInnings: number;
  createdAt: string;
  updatedAt: string;
}

export interface PlayerRecord {
  id: string;
  name: string;
  team: string;
  role: PlayerRole;
  createdAt: string;
}

export interface InningsRecord {
  id: string;
  matchId: string;
  inningsNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  createdAt: string;
}

export interface BallRecord {
  id: string;
  matchId: string;
  inningsId: string;
  seq: number;
  overNumber: number;
  ballNumber: number;
  striker: string;
  nonStriker: string;
  bowler: string;
  runsOffBat: number;
  extras: number;
  extraType: ExtraType | null;
  totalRuns: number;
  isLegalDelivery: boolean;
  wicket: boolean;
  wicketType: WicketType | null;
  dismissedPlayer: string | null;
  commentary: string;
  aiCommentary?: string | null;
  idempotencyKey?: string | null;
  createdAt: string;
}

export interface PredictionRecord {
  id: string;
  matchId: string;
  userId: string;
  inningsNumber: number;
  overNumber: number;
  bucket: PredictionBucket;
  points: number;
  status: PredictionStatus;
  scoredAt: string | null;
  createdAt: string;
}

export interface SubmitPredictionRequest {
  matchId: string;
  inningsNumber: number;
  overNumber: number;
  bucket: PredictionBucket;
}

export interface SubmitPredictionResponse {
  prediction: PredictionRecord;
}

export interface UserPredictionsResponse {
  matchId: string;
  predictions: PredictionRecord[];
}

export interface MatchOverPredictionsResponse {
  matchId: string;
  inningsNumber: number;
  overNumber: number;
  predictions: PredictionRecord[];
}

export interface PredictionBucketCount {
  bucket: PredictionBucket;
  count: number;
}

export interface MatchPredictionStatsResponse {
  matchId: string;
  inningsNumber?: number;
  overNumber?: number;
  totalPredictions: number;
  scoredPredictions: number;
  pendingPredictions: number;
  totalPointsAwarded: number;
  buckets: PredictionBucketCount[];
}

export interface ScoreOverResponse {
  matchId: string;
  inningsNumber: number;
  overNumber: number;
  actualRuns: number;
  actualBucket: PredictionBucket;
  scoredCount: number;
  totalPointsAwarded: number;
}

export interface LeaderboardEntry {
  userId: string;
  name: string;
  totalPoints: number;
  predictionsCount: number;
}

export interface RankedLeaderboardEntry extends LeaderboardEntry {
  rank: number;
  scoredPredictionsCount: number;
}

export interface LeaderboardPagination {
  limit: number;
  offset: number;
  totalEntries: number;
  hasMore: boolean;
}

export interface MatchLeaderboardResponse {
  matchId: string;
  leaderboard: RankedLeaderboardEntry[];
  pagination: LeaderboardPagination;
}

export interface ChatMessageRecord {
  id: string;
  matchId: string;
  userId: string;
  userName?: string;
  userRole?: UserRole;
  text: string;
  moderationStatus: ModerationStatus;
  createdAt: string;
}

export interface CreateChatMessageRequest {
  text: string;
}

export interface CreateChatMessageResponse {
  message: ChatMessageRecord;
}

export interface ChatPagination {
  limit: number;
  nextCursor: string | null;
  hasMore: boolean;
}

export interface ChatMessagesPageResponse {
  matchId: string;
  messages: ChatMessageRecord[];
  pagination: ChatPagination;
}

export interface ChatStatsResponse {
  matchId: string;
  approvedCount: number;
  totalCount: number;
  uniqueParticipants: number;
}

export interface AiCommentaryRecord {
  id: string;
  matchId: string;
  ballSeq: number;
  commentary: string;
  createdAt: string;
}

export interface InningsScoreboardItem extends InningsRecord {
  overs: string;
  currentRunRate: number;
}

export interface MatchListResponse {
  matches: MatchRecord[];
}

export interface MatchDetailResponse {
  match: MatchRecord;
  innings: InningsScoreboardItem[];
}

export interface MatchBallsResponse {
  balls: BallRecord[];
}

export interface PlayerMatchStats {
  playerId: string;
  name: string;
  team: string;
  role: PlayerRole;
  batting: {
    runs: number;
    ballsFaced: number;
    fours: number;
    sixes: number;
    isOut: boolean;
  };
  bowling: {
    legalBalls: number;
    overs: string;
    runsConceded: number;
    wickets: number;
  };
}

export interface MatchPlayersResponse {
  matchId: string;
  players: PlayerMatchStats[];
}

export interface MatchScorecardResponse {
  match: MatchRecord;
  status: MatchStatus;
  currentInningsNumber: number;
  currentInnings: InningsScoreboardItem | null;
  innings: InningsScoreboardItem[];
  latestSeq: number;
  recentBalls: BallRecord[];
  players: PlayerRecord[];
}

// ============================================================================
// WebSocket Real-Time Contracts (Module 05)
// ============================================================================

export interface WsSubscribeMessage {
  type: 'subscribe';
  matchId: string;
  lastSeq?: number;
}

export interface WsUnsubscribeMessage {
  type: 'unsubscribe';
  matchId: string;
}

export interface WsPingMessage {
  type: 'ping';
  clientTime?: number;
}

export type WsClientMessage =
  | WsSubscribeMessage
  | WsUnsubscribeMessage
  | WsPingMessage;

export interface WsConnectedMessage {
  type: 'connected';
  clientId: string;
  serverTime: string;
}

export interface WsSubscribedMessage {
  type: 'subscribed';
  matchId: string;
  lastSeq?: number;
}

export interface WsUnsubscribedMessage {
  type: 'unsubscribed';
  matchId: string;
}

export interface WsBallDeliveryMessage {
  type: 'ball_delivery';
  matchId: string;
  seq: number;
  ball: BallRecord;
  innings: InningsScoringState;
}

export interface WsBallEventMessage {
  type: 'ball';
  matchId: string;
  seq: number;
  ball: BallRecord;
  innings: InningsScoringState;
}

export interface WsReplayCompleteMessage {
  type: 'replay_complete';
  matchId: string;
  fromSeq: number;
  toSeq: number;
  replayedCount: number;
}

export interface WsMatchStatusMessage {
  type: 'match_status';
  matchId: string;
  status: MatchStatus;
  currentInnings: number;
}

export interface WsPredictionOverScoredMessage {
  type: 'prediction_over_scored';
  matchId: string;
  inningsNumber: number;
  overNumber: number;
  actualRuns: number;
  actualBucket: PredictionBucket;
  scoredCount: number;
  totalPointsAwarded: number;
  leaderboardUpdated: boolean;
}

export interface WsChatMessagePayload {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  userRole: UserRole;
  text: string;
  createdAt: string;
}

export interface WsChatMessage {
  type: 'chat_message';
  matchId: string;
  message: WsChatMessagePayload;
}

export interface AskMatchRequest {
  question: string;
}

export interface AskMatchResponse {
  answer: string;
}

export interface WsBallCommentaryMessage {
  type: 'ball_commentary';
  matchId: string;
  ballSeq: number;
  commentary: string;
  createdAt: string;
}

export interface WsPongMessage {
  type: 'pong';
  serverTime: string;
  clientTime?: number;
}

export interface WsErrorMessage {
  type: 'error';
  code: string;
  message: string;
}

export type WsServerMessage =
  | WsConnectedMessage
  | WsSubscribedMessage
  | WsUnsubscribedMessage
  | WsBallDeliveryMessage
  | WsBallEventMessage
  | WsReplayCompleteMessage
  | WsMatchStatusMessage
  | WsPredictionOverScoredMessage
  | WsChatMessage
  | WsBallCommentaryMessage
  | WsPongMessage
  | WsErrorMessage;

// ============================================================================
// Match Replay Contracts
// ============================================================================

export interface ReplayCycleSummary {
  cycleId: number;
  innings: InningsScoreboardItem[];
}

export interface MatchReplayResponse {
  matchId: string;
  cycleId: number;
  inningsNumber: number;
  availableCycles: ReplayCycleSummary[];
  innings: InningsScoreboardItem | null;
  balls: BallRecord[];
}
