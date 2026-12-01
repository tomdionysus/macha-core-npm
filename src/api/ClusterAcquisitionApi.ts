import type { AcquisitionApi, AcquisitionSnapshot, ClearOptions, IngestAddOptions, IngestAddResult, IngestJob, IngestJobDetail, TorrentAddOptions, TorrentAddResult, TorrentJob, TorrentJobUpdate, TorrentNodes } from './AcquisitionApi.js';
import type { MachaEndpoint } from '../cluster/EndpointRegistry.js';
import { ClusterEndpointRouter } from '../cluster/endpointRouting.js';
import { MachaAcquisitionApi } from './MachaAcquisitionApi.js';
import { NO_AUTH, type AuthenticatedFetch } from './SessionManager.js';

export class ClusterAcquisitionApi implements AcquisitionApi {
  private readonly apis = new Map<string, MachaAcquisitionApi>();
  constructor(private readonly router: ClusterEndpointRouter, private readonly auth: AuthenticatedFetch = NO_AUTH) {}

  snapshot(): Promise<AcquisitionSnapshot> { return this.read((api) => api.snapshot()); }
  submitPath(path: string, options?: IngestAddOptions): Promise<IngestAddResult> { return this.write((api) => api.submitPath(path, options)); }
  ingestJob(id: string): Promise<IngestJobDetail> { return this.read((api) => api.ingestJob(id)); }
  submitMagnet(magnet: string, options?: TorrentAddOptions): Promise<TorrentAddResult> { return this.write((api) => api.submitMagnet(magnet, options)); }
  pauseIngest(id: string): Promise<IngestJob> { return this.write((api) => api.pauseIngest(id)); }
  pauseIngestFile(jobId: string, index: number): Promise<IngestJob> { return this.write((api) => api.pauseIngestFile(jobId, index)); }
  resumeIngestFile(jobId: string, index: number): Promise<IngestJob> { return this.write((api) => api.resumeIngestFile(jobId, index)); }
  cancelIngestFile(jobId: string, index: number): Promise<IngestJob> { return this.write((api) => api.cancelIngestFile(jobId, index)); }
  resumeIngest(id: string): Promise<IngestJob> { return this.write((api) => api.resumeIngest(id)); }
  cancelIngest(id: string): Promise<IngestJob> { return this.write((api) => api.cancelIngest(id)); }
  clearIngest(id: string, options?: ClearOptions): Promise<void> { return this.write((api) => api.clearIngest(id, options)); }
  pauseTorrent(id: string): Promise<TorrentJob> { return this.write((api) => api.pauseTorrent(id)); }
  resumeTorrent(id: string): Promise<TorrentJob> { return this.write((api) => api.resumeTorrent(id)); }
  retryTorrent(id: string): Promise<TorrentJob> { return this.write((api) => api.retryTorrent(id)); }
  cancelTorrent(id: string): Promise<TorrentJob> { return this.write((api) => api.cancelTorrent(id)); }
  clearTorrent(id: string, options?: ClearOptions): Promise<void> { return this.write((api) => api.clearTorrent(id, options)); }
  updateTorrent(id: string, update: TorrentJobUpdate): Promise<TorrentJob> { return this.write((api) => api.updateTorrent(id, update)); }
  torrentNodes(): Promise<TorrentNodes> { return this.read((api) => api.torrentNodes()); }

  private async read<T>(operation: (api: MachaAcquisitionApi) => Promise<T>): Promise<T> {
    return this.router.request((endpoint) => operation(this.api(endpoint)));
  }

  private async write<T>(operation: (api: MachaAcquisitionApi) => Promise<T>): Promise<T> {
    return this.router.mutation((endpoint) => operation(this.api(endpoint)));
  }

  private api(endpoint: MachaEndpoint): MachaAcquisitionApi {
    let api = this.apis.get(endpoint.id);
    if (!api) { api = new MachaAcquisitionApi(endpoint.baseUrl, this.auth); this.apis.set(endpoint.id, api); }
    return api;
  }
}
