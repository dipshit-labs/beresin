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

export interface RequestSignalOptions {
  readonly signal?: AbortSignal
}

export interface SubmitBriefOptions {
  readonly idempotencyKey?: string
}

export interface ApiTransport {
  readonly acceptProjectFinalDelivery: (
    commissionId: string,
    payload: AcceptFinalDelivery,
  ) => Promise<FinalDeliveryAcceptance>
  readonly acceptProposalVersion: (
    commissionId: string,
    proposalVersionId: string,
  ) => Promise<ProposalAcceptance>
  readonly applyCommissionRecommendation: (
    commissionId: string,
    payload: ApplyRecommendation,
  ) => Promise<Draft>
  readonly archiveService: (serviceId: string) => Promise<void>
  readonly bypassCommissionClarification: (commissionId: string) => Promise<Clarification>
  readonly closeCommission: (commissionId: string) => Promise<void>
  readonly createBriefUpload: (
    designerSlug: string,
    serviceSlug: string,
    payload: UploadFile,
  ) => Promise<BriefUploadReservation>
  readonly createDesignerWorkVersionComment: (
    projectId: string,
    workVersionId: string,
    payload: CreateWorkVersionComment,
  ) => Promise<WorkVersionComment>
  readonly createGuestWorkVersionComment: (
    commissionId: string,
    workVersionId: string,
    payload: CreateWorkVersionComment,
  ) => Promise<WorkVersionComment>
  readonly createProjectReview: (projectId: string, workVersionId: string) => Promise<Review>
  readonly createProjectUpload: (projectId: string, payload: UploadFile) => Promise<PresignedUpload>
  readonly createProjectWorkVersion: (
    projectId: string,
    payload: CreateWorkVersion,
  ) => Promise<WorkVersion>
  readonly createService: (payload: ServiceCreate) => Promise<Service>
  readonly createServiceSampleUpload: (
    serviceId: string,
    payload: ServiceSampleUpload,
  ) => Promise<PresignedUpload>
  readonly decideProjectChangeOffer: (
    commissionId: string,
    changeOfferId: string,
    payload: DecideChangeOffer,
  ) => Promise<Project>
  readonly decideProjectReview: (
    commissionId: string,
    reviewId: string,
    payload: DecideReview,
  ) => Promise<Project>
  readonly declineProposalVersion: (
    commissionId: string,
    proposalVersionId: string,
    payload: DeclineProposalVersion,
  ) => Promise<ProposalVersion>
  readonly getCommissionAnalysis: (
    commissionId: string,
    options?: RequestSignalOptions,
  ) => Promise<AgentRun>
  readonly getCommissionFileDownload: (
    commissionId: string,
    fileId: string,
  ) => Promise<PresignedDownload>
  readonly getDemoLauncher: () => Promise<DemoLauncher>
  readonly getDesignerCommission: (
    commissionId: string,
    options?: RequestSignalOptions,
  ) => Promise<DesignerCommission>
  readonly getDesignerProject: (
    projectId: string,
    options?: RequestSignalOptions,
  ) => Promise<Project>
  readonly getDesignerSession: () => Promise<DesignerSession>
  readonly getGuestCommission: (commissionId: string) => Promise<GuestCommission>
  readonly getPublicService: (designerSlug: string, serviceSlug: string) => Promise<PublicService>
  readonly getService: (serviceId: string) => Promise<Service>
  readonly getWorkspace: () => Promise<Workspace>
  readonly listDesignerProjects: (options?: RequestSignalOptions) => Promise<ProjectTracker>
  readonly listInboxCommissions: (options?: RequestSignalOptions) => Promise<Inbox>
  readonly listPublicServices: (designerSlug: string) => Promise<PublicServiceList>
  readonly listServices: () => Promise<ServiceList>
  readonly replyToCommissionClarification: (
    commissionId: string,
    payload: ClarificationReply,
  ) => Promise<Clarification>
  readonly rerunCommissionAnalysis: (commissionId: string) => Promise<AgentRun>
  readonly resendGuestVerification: (
    commissionId: string,
  ) => Promise<GuestVerificationResendReceipt>
  readonly saveCommissionDraft: (commissionId: string, payload: DraftWrite) => Promise<Draft>
  readonly sendProjectChangeOffer: (
    projectId: string,
    payload: ChangeOfferTerms,
  ) => Promise<ChangeOffer>
  readonly sendProposalVersion: (
    commissionId: string,
    payload: SendProposalVersion,
  ) => Promise<ProposalVersion>
  readonly signInDesigner: (credentials: DesignerCredentials) => Promise<DesignerSession>
  readonly signOutDesigner: () => Promise<void>
  readonly startDemoDesignerSession: () => Promise<void>
  readonly submitBrief: (
    designerSlug: string,
    serviceSlug: string,
    payload: BriefSubmission,
    options?: SubmitBriefOptions,
  ) => Promise<BriefReceipt>
  readonly submitProjectFinalDelivery: (
    projectId: string,
    payload: SubmitFinalDelivery,
  ) => Promise<Project>
  readonly updateProjectMilestone: (
    projectId: string,
    milestoneId: string,
    payload: UpdateMilestoneStatus,
  ) => Promise<Milestone>
  readonly updateProjectStatus: (
    projectId: string,
    payload: UpdateProjectStatus,
  ) => Promise<Project>
  readonly updateService: (serviceId: string, patch: ServicePatch) => Promise<Service>
  readonly updateWorkspace: (patch: WorkspacePatch) => Promise<Workspace>
  readonly uploadFileToPresignedUrl: (upload: PresignedUpload, file: Blob | File) => Promise<void>
  readonly verifyGuestClient: (commissionId: string, payload: GuestVerification) => Promise<void>
}
