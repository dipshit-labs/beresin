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

export interface ApiTransport {
  readonly acceptProposalVersion: (
    commissionId: string,
    proposalVersionId: string,
  ) => Promise<ProposalAcceptance>
  readonly archiveService: (serviceId: string) => Promise<void>
  readonly createBriefUpload: (
    designerSlug: string,
    serviceSlug: string,
    payload: UploadFile,
  ) => Promise<BriefUploadReservation>
  readonly createService: (payload: ServiceCreate) => Promise<Service>
  readonly createServiceSampleUpload: (
    serviceId: string,
    payload: ServiceSampleUpload,
  ) => Promise<PresignedUpload>
  readonly declineProposalVersion: (
    commissionId: string,
    proposalVersionId: string,
    payload: DeclineProposalVersion,
  ) => Promise<ProposalVersion>
  readonly getCommissionFileDownload: (
    commissionId: string,
    fileId: string,
  ) => Promise<PresignedDownload>
  readonly getDemoLauncher: () => Promise<DemoLauncher>
  readonly getDesignerSession: () => Promise<DesignerSession>
  readonly getGuestCommission: (commissionId: string) => Promise<GuestCommission>
  readonly getPublicService: (designerSlug: string, serviceSlug: string) => Promise<PublicService>
  readonly getService: (serviceId: string) => Promise<Service>
  readonly getWorkspace: () => Promise<Workspace>
  readonly listPublicServices: (designerSlug: string) => Promise<PublicServiceList>
  readonly listServices: () => Promise<ServiceList>
  readonly replyToCommissionClarification: (
    commissionId: string,
    payload: ClarificationReply,
  ) => Promise<Clarification>
  readonly resendGuestVerification: (
    commissionId: string,
  ) => Promise<GuestVerificationResendReceipt>
  readonly signInDesigner: (credentials: DesignerCredentials) => Promise<DesignerSession>
  readonly signOutDesigner: () => Promise<void>
  readonly startDemoDesignerSession: () => Promise<void>
  readonly submitBrief: (
    designerSlug: string,
    serviceSlug: string,
    payload: BriefSubmission,
  ) => Promise<BriefReceipt>
  readonly updateService: (serviceId: string, patch: ServicePatch) => Promise<Service>
  readonly updateWorkspace: (patch: WorkspacePatch) => Promise<Workspace>
  readonly uploadFileToPresignedUrl: (upload: PresignedUpload, file: Blob | File) => Promise<void>
  readonly verifyGuestClient: (commissionId: string, payload: GuestVerification) => Promise<void>
}
