import { extentAvailability } from './availability.js';
import { envelopeArray, fetchWithTimeout, mergeRequestHeaders, normalizeBaseUrl, queryString, readJsonBody, readResponseBody } from './httpCompat.js';
import { isGatewayConnectionFailure, serverUnreachable } from './serverConnection.js';
import { NO_AUTH, type AuthenticatedFetch } from './SessionManager.js';
import { parseErrorEnvelope } from './errorEnvelope.js';
import { MachaApiError } from './MachaCatalogueApi.js';
import type { MediaTechnicalProfile, MediaTechnicalStream } from '../types.js';
import { defaultStream } from '../playback/choosePlaybackInstruction.js';
import type { PlaybackFactsApi, PlaybackFactsReport, PlaybackMediaFacts, PlaybackOperations, UnavailableMedia } from './PlaybackFactsApi.js';

interface WireFactsStream {
  index: number;
  type: 'video' | 'audio' | 'subtitle' | 'other';
  codec: string;
  profile?: string;
  language?: string;
  default?: boolean;
  forced?: boolean;
  width?: number;
  height?: number;
  channels?: number;
  sample_rate?: number;
  bit_depth?: number;
  bitrate?: number;
  level?: number;
  color_transfer?: string;
  dolby_vision_profile?: number;
  dolby_vision_compatibility?: number;
  /** From server 0.58.0; see `MediaTechnicalStream.copyInto`. */
  copy_into?: { fmp4?: boolean; mpegts?: boolean };
}

function mapStream(stream: WireFactsStream): MediaTechnicalStream {
  return {
    index: stream.index,
    type: stream.type,
    codec: stream.codec,
    profile: stream.profile ?? '',
    language: stream.language ?? '',
    default: stream.default ?? false,
    forced: stream.forced ?? false,
    width: stream.width || undefined,
    height: stream.height || undefined,
    channels: stream.channels || undefined,
    sampleRate: stream.sample_rate || undefined,
    bitDepth: stream.bit_depth || undefined,
    bitrate: stream.bitrate || undefined,
    level: stream.level || undefined,
    colorTransfer: stream.color_transfer || undefined,
    dolbyVisionProfile: stream.dolby_vision_profile,
    dolbyVisionCompatibility: stream.dolby_vision_compatibility,
    ...(stream.copy_into && typeof stream.copy_into === 'object'
      ? { copyInto: { fmp4: stream.copy_into.fmp4 === true, mpegts: stream.copy_into.mpegts === true } }
      : {}),
  };
}

function streamPair(field: unknown): { video: boolean; audio: boolean } {
  const pair = (field && typeof field === 'object' ? field : {}) as Record<string, unknown>;
  return { video: pair.video === true, audio: pair.audio === true };
}

function mapOperations(value: unknown, streams: readonly MediaTechnicalStream[]): PlaybackOperations {
  const record = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  // Server 0.58.0 moved copy support onto each stream and dropped the pair
  // from `operations`. The pair is then the default streams' answer, which is
  // what an older node's pair meant, so a consumer reading `operations` sees
  // one shape from either. The chooser reads the stream's own answer first.
  const video = defaultStream(streams, 'video');
  const audio = defaultStream(streams, 'audio');
  const fromStreams = (key: 'fmp4' | 'mpegts') => ({ video: video?.copyInto?.[key] === true, audio: audio?.copyInto?.[key] === true });
  // Absent reads as "cannot", not "can". This gates instructions, so an
  // unknown answer must never be optimistic; the whole point is to stop
  // asking for something the node will refuse.
  return {
    direct: record.direct === true,
    copyIntoFmp4: record.copy_into_fmp4 !== undefined ? streamPair(record.copy_into_fmp4) : fromStreams('fmp4'),
    copyIntoMpegts: record.copy_into_mpegts !== undefined ? streamPair(record.copy_into_mpegts) : fromStreams('mpegts'),
    transcodeVideo: record.transcode_video === true,
    transcodeAudio: record.transcode_audio === true,
  };
}

/**
 * How long one node has to answer a facts lookup, body included. A node
 * probes an item's files one after another, each for up to its
 * `probe_timeout_ms`, 20 s unless configured. It does not state that figure,
 * and the lookup does not know how many files there are, so this is one
 * file's probe at the default and 4 s of transport: a guess. An item with
 * several slow files can outlast it, and then the next node is asked.
 */
export const FACTS_TIMEOUT_MS = 24_000;

export class MachaPlaybackFactsApi implements PlaybackFactsApi {
  private readonly baseUrl: string;

  constructor(baseUrl: string, private readonly auth: AuthenticatedFetch = NO_AUTH) {
    this.baseUrl = normalizeBaseUrl(baseUrl);
  }

  async facts(ref: { itemId?: string; mediaId?: string }, signal?: AbortSignal): Promise<PlaybackMediaFacts[]> {
    return (await this.factsReport(ref, signal)).files;
  }

  async factsReport(ref: { itemId?: string; mediaId?: string }, signal?: AbortSignal): Promise<PlaybackFactsReport> {
    const query = queryString([
      ['item_id', ref.itemId],
      ['media_id', ref.mediaId],
    ]);
    if (!query) throw new MachaApiError('Playback facts need an item id or a media id.', 400, 'invalid_request');

    const body = await fetchWithTimeout(
      (url, init) => this.auth.fetch(url, init ?? {}),
      `${this.baseUrl}/api/v1/playback/media?${query}`,
      { method: 'GET', headers: mergeRequestHeaders(undefined, { Accept: 'application/json' }), signal },
      FACTS_TIMEOUT_MS,
      (response) => this.answer(response),
    );
    const media = envelopeArray<unknown>(body, 'media', (message) => new MachaApiError(message, 502, 'invalid_response'));
    const record = body as { item_id?: unknown; unavailable?: unknown };
    const unavailable = (Array.isArray(record.unavailable) ? record.unavailable : []).flatMap((entry): UnavailableMedia[] => {
      const item = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
      if (typeof item.media_id !== 'string') return [];
      return [{
        mediaId: item.media_id,
        reason: typeof item.reason === 'string' ? item.reason : 'unknown',
        ...(typeof item.message === 'string' && item.message ? { message: item.message } : {}),
      }];
    });
    const files = media.flatMap((entry) => {
      const item = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
      const mediaId = typeof item.media_id === 'string' ? item.media_id : undefined;
      if (!mediaId) return [];
      const streams = (Array.isArray(item.streams) ? item.streams : [])
        .filter((stream): stream is WireFactsStream => Boolean(stream) && typeof stream === 'object');
      const profile: MediaTechnicalProfile = {
        mediaId,
        format: typeof item.format === 'string' ? item.format : '',
        // `""` is the server's answer for a container it cannot name: an
        // absent value, not a value. Normalised here so one shape reaches
        // every consumer.
        container: (typeof item.container === 'string' ? item.container.trim() : '') || undefined,
        durationMs: typeof item.duration_ms === 'number' ? item.duration_ms : 0,
        bitrate: typeof item.bitrate === 'number' ? item.bitrate : 0,
        sizeBytes: typeof item.size === 'number' ? item.size : undefined,
        streams: streams.map(mapStream),
      };
      const availability = extentAvailability(item);
      return [{
        mediaId,
        itemId: typeof record.item_id === 'string' ? record.item_id : undefined,
        path: typeof item.path === 'string' ? item.path : undefined,
        sizeBytes: profile.sizeBytes,
        profile,
        operations: mapOperations(item.operations, profile.streams),
        ...(availability ? { availability } : {}),
      }];
    });
    return { files, unavailable };
  }

  /**
   * The body of a success, or a failure the next node is asked after. A body
   * that is not JSON or that breaks off is never read as an item with no files.
   */
  private async answer(response: Response): Promise<unknown> {
    if (!response.ok) {
      const { body, wasJson } = await readResponseBody(response);
      if (isGatewayConnectionFailure(response, wasJson)) throw serverUnreachable();
      const parsed = parseErrorEnvelope(body, `${response.status} ${response.statusText}`);
      throw new MachaApiError(`Macha playback facts failed: ${parsed.message}`, response.status, parsed.code, parsed.detail);
    }
    try {
      return await readJsonBody<unknown>(response);
    } catch (error) {
      if (error instanceof SyntaxError) throw new MachaApiError('Macha playback facts answered with a body that is not JSON.', 502, 'invalid_response');
      throw error;
    }
  }
}
