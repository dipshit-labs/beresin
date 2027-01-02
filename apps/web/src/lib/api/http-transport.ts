import type { ApiTransport, RequestSignalOptions, SubmitBriefOptions } from './transport'
import type {
  AcceptFinalDelivery,
  AgentRun,
  ApplyRecommendation,
  BriefReceipt,
  BriefSubmission,
  BriefUploadReservation,
  ChangeOffer,
  ChangeOfferTerms,
  Clarification,
  ClarificationReply,
  CreateWorkVersion,
  CreateWorkVersionComment,
  DecideChangeOffer,
  DecideReview,
  DeclineProposalVersion,
  DemoLauncher,
  DesignerCommission,
  DesignerCredentials,
  DesignerSession,
  Draft,
  DraftWrite,
  FinalDeliveryAcceptance,
  GuestCommission,
  GuestVerification,
  GuestVerificationResendReceipt,
  Inbox,
  Milestone,
  PresignedDownload,
  PresignedUpload,
  Project,
  ProjectTracker,
  ProposalAcceptance,
  ProposalVersion,
  PublicService,
  PublicServiceList,
  Review,
  SendProposalVersion,
  Service,
  ServiceCreate,
  ServiceList,
  ServicePatch,
  ServiceSampleUpload,
  SubmitFinalDelivery,
  UpdateMilestoneStatus,
  UpdateProjectStatus,
  UploadFile,
  Workspace,
  WorkspacePatch,
  WorkVersion,
  WorkVersionComment,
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
  readonly headers?: Readonly<Record<string, string>>
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  readonly path: string
  readonly signal?: AbortSignal
}

function isAbortError(error: unknown): boolean {
  return (
    (typeof DOMException !== 'undefined' &&
      error instanceof DOMException &&
      error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  )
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

function createAbortError(signal?: AbortSignal): unknown {
  const reason: unknown = signal?.reason
  if (
    reason instanceof Error ||
    (typeof DOMException !== 'undefined' && reason instanceof DOMException)
  ) {
    return reason
  }
  return new DOMException('The operation was aborted.', 'AbortError')
}

async function parseJsonOrAbort<T>(response: Response, signal?: AbortSignal): Promise<T> {
  if (!response.ok) {
    const apiError = await parseProblemResponse(response)
    if (signal?.aborted) {
      throw createAbortError(signal)
    }
    throw apiError
  }

  if (response.status === 204) {
    return undefined as T
  }

  try {
    return (await response.json()) as T
  } catch (error) {
    if (isAbortError(error) || signal?.aborted) {
      throw isAbortError(error) ? error : createAbortError(signal)
    }
    throw error
  }
}

export function createHttpApiTransport(options: HttpApiTransportOptions = {}): ApiTransport {
  const baseUrl = (options.baseUrl ?? '/api/v1').replace(/\/+$/, '')
  const fetchFn = options.fetchImpl ?? globalThis.fetch.bind(globalThis)

  async function requestJson<T>(req: RequestOptions): Promise<T> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...req.headers,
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
        ...(req.signal ? { signal: req.signal } : {}),
      })
    } catch (error) {
      if (isAbortError(error)) {
        throw error
      }
      throw createNetworkError('Gagal terhubung ke server API.')
    }

    return parseJsonOrAbort<T>(response, req.signal)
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
      options?: SubmitBriefOptions,
    ): Promise<BriefReceipt> {
      return requestJson<BriefReceipt>({
        authenticated: false,
        body: payload,
        cache: 'no-store',
        ...(options?.idempotencyKey
          ? { headers: { 'Idempotency-Key': options.idempotencyKey } }
          : {}),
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

    listInboxCommissions(reqOptions?: RequestSignalOptions): Promise<Inbox> {
      return requestJson<Inbox>({
        authenticated: true,
        cache: 'no-store',
        method: 'GET',
        path: '/designer/inbox',
        signal: reqOptions?.signal,
      })
    },

    getDesignerCommission(
      commissionId: string,
      reqOptions?: RequestSignalOptions,
    ): Promise<DesignerCommission> {
      return requestJson<DesignerCommission>({
        authenticated: true,
        cache: 'no-store',
        method: 'GET',
        path: `/designer/commissions/${encodeURIComponent(commissionId)}`,
        signal: reqOptions?.signal,
      })
    },

    getCommissionAnalysis(
      commissionId: string,
      reqOptions?: RequestSignalOptions,
    ): Promise<AgentRun> {
      return requestJson<AgentRun>({
        authenticated: true,
        cache: 'no-store',
        method: 'GET',
        path: `/designer/commissions/${encodeURIComponent(commissionId)}/analysis`,
        signal: reqOptions?.signal,
      })
    },

    rerunCommissionAnalysis(commissionId: string): Promise<AgentRun> {
      return requestJson<AgentRun>({
        authenticated: true,
        cache: 'no-store',
        method: 'POST',
        path: `/designer/commissions/${encodeURIComponent(commissionId)}/analysis`,
      })
    },

    saveCommissionDraft(commissionId: string, payload: DraftWrite): Promise<Draft> {
      return requestJson<Draft>({
        authenticated: true,
        body: payload,
        cache: 'no-store',
        method: 'PUT',
        path: `/designer/commissions/${encodeURIComponent(commissionId)}/draft`,
      })
    },

    applyCommissionRecommendation(
      commissionId: string,
      payload: ApplyRecommendation,
    ): Promise<Draft> {
      return requestJson<Draft>({
        authenticated: true,
        body: payload,
        cache: 'no-store',
        method: 'POST',
        path: `/designer/commissions/${encodeURIComponent(commissionId)}/draft/apply-recommendation`,
      })
    },

    closeCommission(commissionId: string): Promise<void> {
      return requestJson<void>({
        authenticated: true,
        cache: 'no-store',
        method: 'POST',
        path: `/designer/commissions/${encodeURIComponent(commissionId)}/close`,
      })
    },

    bypassCommissionClarification(commissionId: string): Promise<Clarification> {
      return requestJson<Clarification>({
        authenticated: true,
        cache: 'no-store',
        method: 'POST',
        path: `/designer/commissions/${encodeURIComponent(commissionId)}/clarifications/bypass`,
      })
    },

    sendProposalVersion(
      commissionId: string,
      payload: SendProposalVersion,
    ): Promise<ProposalVersion> {
      return requestJson<ProposalVersion>({
        authenticated: true,
        body: payload,
        cache: 'no-store',
        method: 'POST',
        path: `/designer/commissions/${encodeURIComponent(commissionId)}/proposal-versions`,
      })
    },

    listDesignerProjects(reqOptions?: RequestSignalOptions): Promise<ProjectTracker> {
      return requestJson<ProjectTracker>({
        authenticated: true,
        cache: 'no-store',
        method: 'GET',
        path: '/designer/projects',
        signal: reqOptions?.signal,
      })
    },

    getDesignerProject(projectId: string, reqOptions?: RequestSignalOptions): Promise<Project> {
      return requestJson<Project>({
        authenticated: true,
        cache: 'no-store',
        method: 'GET',
        path: `/designer/projects/${encodeURIComponent(projectId)}`,
        signal: reqOptions?.signal,
      })
    },

    updateProjectStatus(projectId: string, payload: UpdateProjectStatus): Promise<Project> {
      return requestJson<Project>({
        authenticated: true,
        body: payload,
        cache: 'no-store',
        method: 'PATCH',
        path: `/designer/projects/${encodeURIComponent(projectId)}`,
      })
    },

    updateProjectMilestone(
      projectId: string,
      milestoneId: string,
      payload: UpdateMilestoneStatus,
    ): Promise<Milestone> {
      return requestJson<Milestone>({
        authenticated: true,
        body: payload,
        cache: 'no-store',
        method: 'PATCH',
        path: `/designer/projects/${encodeURIComponent(projectId)}/milestones/${encodeURIComponent(milestoneId)}`,
      })
    },

    createProjectUpload(projectId: string, payload: UploadFile): Promise<PresignedUpload> {
      return requestJson<PresignedUpload>({
        authenticated: true,
        body: payload,
        cache: 'no-store',
        method: 'POST',
        path: `/designer/projects/${encodeURIComponent(projectId)}/uploads`,
      })
    },

    createProjectWorkVersion(projectId: string, payload: CreateWorkVersion): Promise<WorkVersion> {
      return requestJson<WorkVersion>({
        authenticated: true,
        body: payload,
        cache: 'no-store',
        method: 'POST',
        path: `/designer/projects/${encodeURIComponent(projectId)}/work-versions`,
      })
    },

    createDesignerWorkVersionComment(
      projectId: string,
      workVersionId: string,
      payload: CreateWorkVersionComment,
    ): Promise<WorkVersionComment> {
      return requestJson<WorkVersionComment>({
        authenticated: true,
        body: payload,
        cache: 'no-store',
        method: 'POST',
        path: `/designer/projects/${encodeURIComponent(projectId)}/work-versions/${encodeURIComponent(workVersionId)}/comments`,
      })
    },

    createGuestWorkVersionComment(
      commissionId: string,
      workVersionId: string,
      payload: CreateWorkVersionComment,
    ): Promise<WorkVersionComment> {
      return requestJson<WorkVersionComment>({
        authenticated: true,
        body: payload,
        cache: 'no-store',
        method: 'POST',
        path: `/commissions/${encodeURIComponent(commissionId)}/work-versions/${encodeURIComponent(workVersionId)}/comments`,
      })
    },

    createProjectReview(projectId: string, workVersionId: string): Promise<Review> {
      return requestJson<Review>({
        authenticated: true,
        cache: 'no-store',
        method: 'POST',
        path: `/designer/projects/${encodeURIComponent(projectId)}/work-versions/${encodeURIComponent(workVersionId)}/reviews`,
      })
    },

    decideProjectReview(
      commissionId: string,
      reviewId: string,
      payload: DecideReview,
    ): Promise<Project> {
      return requestJson<Project>({
        authenticated: true,
        body: payload,
        cache: 'no-store',
        method: 'POST',
        path: `/commissions/${encodeURIComponent(commissionId)}/reviews/${encodeURIComponent(reviewId)}/decision`,
      })
    },

    sendProjectChangeOffer(projectId: string, payload: ChangeOfferTerms): Promise<ChangeOffer> {
      return requestJson<ChangeOffer>({
        authenticated: true,
        body: payload,
        cache: 'no-store',
        method: 'POST',
        path: `/designer/projects/${encodeURIComponent(projectId)}/change-offers`,
      })
    },

    decideProjectChangeOffer(
      commissionId: string,
      changeOfferId: string,
      payload: DecideChangeOffer,
    ): Promise<Project> {
      return requestJson<Project>({
        authenticated: true,
        body: payload,
        cache: 'no-store',
        method: 'POST',
        path: `/commissions/${encodeURIComponent(commissionId)}/change-offers/${encodeURIComponent(changeOfferId)}/decision`,
      })
    },

    submitProjectFinalDelivery(projectId: string, payload: SubmitFinalDelivery): Promise<Project> {
      return requestJson<Project>({
        authenticated: true,
        body: payload,
        cache: 'no-store',
        method: 'POST',
        path: `/designer/projects/${encodeURIComponent(projectId)}/final-delivery`,
      })
    },

    acceptProjectFinalDelivery(
      commissionId: string,
      payload: AcceptFinalDelivery,
    ): Promise<FinalDeliveryAcceptance> {
      return requestJson<FinalDeliveryAcceptance>({
        authenticated: true,
        body: payload,
        cache: 'no-store',
        method: 'POST',
        path: `/commissions/${encodeURIComponent(commissionId)}/final-delivery/accept`,
      })
    },
  }
}
