import type { ApiTransport } from './transport'
import type {
  BriefReceipt,
  BriefSubmission,
  BriefUploadReservation,
  Clarification,
  ClarificationReply,
  DeclineProposalVersion,
  DemoLauncher,
  DesignerCredentials,
  DesignerSession,
  GuestCommission,
  GuestVerification,
  GuestVerificationResendReceipt,
  PresignedDownload,
  PresignedUpload,
  ProposalAcceptance,
  ProposalVersion,
  PublicService,
  PublicServiceList,
  Service,
  ServiceCreate,
  ServiceList,
  ServicePatch,
  ServiceSampleUpload,
  UploadFile,
  Workspace,
  WorkspacePatch,
} from './types'

import { ApiError, parseProblemResponse } from './problem'

export interface HttpApiTransportOptions {
  readonly baseUrl?: string
  readonly fetchImpl?: typeof fetch
}

interface RequestOptions {
  readonly authenticated: boolean
  readonly body?: unknown
  readonly cache?: RequestCache
  readonly method: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  readonly path: string
}

function createNetworkError(message: string): ApiError {
  return new ApiError({
    code: 'network_error',
    detail: message,
    isNetworkError: true,
    status: 503,
    title: 'Network Error',
  })
}

export function createHttpApiTransport(options: HttpApiTransportOptions = {}): ApiTransport {
  const baseUrl = (options.baseUrl ?? '/api/v1').replace(/\/+$/, '')
  const fetchFn = options.fetchImpl ?? globalThis.fetch.bind(globalThis)

  async function requestJson<T>(req: RequestOptions): Promise<T> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    }
    if (req.body !== undefined) {
      headers['Content-Type'] = 'application/json'
    }

    let response: Response
    try {
      response = await fetchFn(`${baseUrl}${req.path}`, {
        body: req.body !== undefined ? JSON.stringify(req.body) : undefined,
        cache: req.cache ?? (req.authenticated ? 'no-store' : 'default'),
        credentials: req.authenticated ? 'include' : 'same-origin',
        headers,
        method: req.method,
      })
    } catch {
      throw createNetworkError('Gagal terhubung ke server API.')
    }

    if (!response.ok) {
      throw await parseProblemResponse(response)
    }

    if (response.status === 204) {
      return undefined as T
    }

    return (await response.json()) as T
  }

  return {
    getDesignerSession(): Promise<DesignerSession> {
      return requestJson<DesignerSession>({
        authenticated: true,
        method: 'GET',
        path: '/designer/session',
      })
    },

    signInDesigner(credentials: DesignerCredentials): Promise<DesignerSession> {
      return requestJson<DesignerSession>({
        authenticated: true,
        body: credentials,
        method: 'POST',
        path: '/designer/session',
      })
    },

    signOutDesigner(): Promise<void> {
      return requestJson<void>({
        authenticated: true,
        method: 'DELETE',
        path: '/designer/session',
      })
    },

    getWorkspace(): Promise<Workspace> {
      return requestJson<Workspace>({
        authenticated: true,
        method: 'GET',
        path: '/designer/workspace',
      })
    },

    updateWorkspace(patch: WorkspacePatch): Promise<Workspace> {
      return requestJson<Workspace>({
        authenticated: true,
        body: patch,
        method: 'PATCH',
        path: '/designer/workspace',
      })
    },

    listServices(): Promise<ServiceList> {
      return requestJson<ServiceList>({
        authenticated: true,
        method: 'GET',
        path: '/designer/services',
      })
    },

    getService(serviceId: string): Promise<Service> {
      return requestJson<Service>({
        authenticated: true,
        method: 'GET',
        path: `/designer/services/${encodeURIComponent(serviceId)}`,
      })
    },

    createService(payload: ServiceCreate): Promise<Service> {
      return requestJson<Service>({
        authenticated: true,
        body: payload,
        method: 'POST',
        path: '/designer/services',
      })
    },

    updateService(serviceId: string, patch: ServicePatch): Promise<Service> {
      return requestJson<Service>({
        authenticated: true,
        body: patch,
        method: 'PATCH',
        path: `/designer/services/${encodeURIComponent(serviceId)}`,
      })
    },

    archiveService(serviceId: string): Promise<void> {
      return requestJson<void>({
        authenticated: true,
        method: 'DELETE',
        path: `/designer/services/${encodeURIComponent(serviceId)}`,
      })
    },

    createServiceSampleUpload(
      serviceId: string,
      payload: ServiceSampleUpload,
    ): Promise<PresignedUpload> {
      return requestJson<PresignedUpload>({
        authenticated: true,
        body: payload,
        method: 'POST',
        path: `/designer/services/${encodeURIComponent(serviceId)}/sample-uploads`,
      })
    },

    async uploadFileToPresignedUrl(upload: PresignedUpload, file: Blob | File): Promise<void> {
      let response: Response
      try {
        response = await fetchFn(upload.url, {
          body: file,
          headers: { ...upload.headers },
          method: 'PUT',
        })
      } catch {
        throw createNetworkError('Gagal mengunggah berkas ke penyimpanan objek.')
      }

      if (!response.ok) {
        throw new ApiError({
          code: 'storage_unavailable',
          detail: 'Penyimpanan objek menolak unggahan berkas.',
          status: response.status >= 400 ? response.status : 503,
          title: 'Upload Failed',
        })
      }
    },

    listPublicServices(designerSlug: string): Promise<PublicServiceList> {
      return requestJson<PublicServiceList>({
        authenticated: false,
        method: 'GET',
        path: `/public/designers/${encodeURIComponent(designerSlug)}/services`,
      })
    },

    getPublicService(designerSlug: string, serviceSlug: string): Promise<PublicService> {
      return requestJson<PublicService>({
        authenticated: false,
        method: 'GET',
        path: `/public/designers/${encodeURIComponent(designerSlug)}/services/${encodeURIComponent(serviceSlug)}`,
      })
    },

    createBriefUpload(
      designerSlug: string,
      serviceSlug: string,
      payload: UploadFile,
    ): Promise<BriefUploadReservation> {
      return requestJson<BriefUploadReservation>({
        authenticated: false,
        body: payload,
        cache: 'no-store',
        method: 'POST',
        path: `/public/designers/${encodeURIComponent(designerSlug)}/services/${encodeURIComponent(serviceSlug)}/brief-uploads`,
      })
    },

    submitBrief(
      designerSlug: string,
      serviceSlug: string,
      payload: BriefSubmission,
    ): Promise<BriefReceipt> {
      return requestJson<BriefReceipt>({
        authenticated: false,
        body: payload,
        cache: 'no-store',
        method: 'POST',
        path: `/public/designers/${encodeURIComponent(designerSlug)}/services/${encodeURIComponent(serviceSlug)}/briefs`,
      })
    },

    getDemoLauncher(): Promise<DemoLauncher> {
      return requestJson<DemoLauncher>({
        authenticated: false,
        cache: 'no-store',
        method: 'GET',
        path: '/demo',
      })
    },

    startDemoDesignerSession(): Promise<void> {
      return requestJson<void>({
        authenticated: true,
        cache: 'no-store',
        method: 'POST',
        path: '/demo/designer-session',
      })
    },

    verifyGuestClient(commissionId: string, payload: GuestVerification): Promise<void> {
      return requestJson<void>({
        authenticated: true,
        body: payload,
        cache: 'no-store',
        method: 'POST',
        path: `/commissions/${encodeURIComponent(commissionId)}/verify`,
      })
    },

    resendGuestVerification(commissionId: string): Promise<GuestVerificationResendReceipt> {
      return requestJson<GuestVerificationResendReceipt>({
        authenticated: false,
        cache: 'no-store',
        method: 'POST',
        path: `/commissions/${encodeURIComponent(commissionId)}/verification-resend`,
      })
    },

    getGuestCommission(commissionId: string): Promise<GuestCommission> {
      return requestJson<GuestCommission>({
        authenticated: true,
        cache: 'no-store',
        method: 'GET',
        path: `/commissions/${encodeURIComponent(commissionId)}`,
      })
    },

    getCommissionFileDownload(commissionId: string, fileId: string): Promise<PresignedDownload> {
      return requestJson<PresignedDownload>({
        authenticated: true,
        cache: 'no-store',
        method: 'GET',
        path: `/commissions/${encodeURIComponent(commissionId)}/files/${encodeURIComponent(fileId)}/download`,
      })
    },

    replyToCommissionClarification(
      commissionId: string,
      payload: ClarificationReply,
    ): Promise<Clarification> {
      return requestJson<Clarification>({
        authenticated: true,
        body: payload,
        cache: 'no-store',
        method: 'POST',
        path: `/commissions/${encodeURIComponent(commissionId)}/clarification-reply`,
      })
    },

    declineProposalVersion(
      commissionId: string,
      proposalVersionId: string,
      payload: DeclineProposalVersion,
    ): Promise<ProposalVersion> {
      return requestJson<ProposalVersion>({
        authenticated: true,
        body: payload,
        cache: 'no-store',
        method: 'POST',
        path: `/commissions/${encodeURIComponent(commissionId)}/proposal-versions/${encodeURIComponent(proposalVersionId)}/decline`,
      })
    },

    acceptProposalVersion(
      commissionId: string,
      proposalVersionId: string,
    ): Promise<ProposalAcceptance> {
      return requestJson<ProposalAcceptance>({
        authenticated: true,
        cache: 'no-store',
        method: 'POST',
        path: `/commissions/${encodeURIComponent(commissionId)}/proposal-versions/${encodeURIComponent(proposalVersionId)}/accept`,
      })
    },
  }
}
