import type {
  DesignerCredentials,
  DesignerSession,
  PresignedUpload,
  PublicService,
  PublicServiceList,
  Service,
  ServiceCreate,
  ServiceList,
  ServicePatch,
  ServiceSampleUpload,
  Workspace,
  WorkspacePatch,
} from './types'

export interface ApiTransport {
  readonly archiveService: (serviceId: string) => Promise<void>
  readonly createService: (payload: ServiceCreate) => Promise<Service>
  readonly createServiceSampleUpload: (
    serviceId: string,
    payload: ServiceSampleUpload,
  ) => Promise<PresignedUpload>
  readonly getDesignerSession: () => Promise<DesignerSession>
  readonly getPublicService: (designerSlug: string, serviceSlug: string) => Promise<PublicService>
  readonly getService: (serviceId: string) => Promise<Service>
  readonly getWorkspace: () => Promise<Workspace>
  readonly listPublicServices: (designerSlug: string) => Promise<PublicServiceList>
  readonly listServices: () => Promise<ServiceList>
  readonly signInDesigner: (credentials: DesignerCredentials) => Promise<DesignerSession>
  readonly signOutDesigner: () => Promise<void>
  readonly updateService: (serviceId: string, patch: ServicePatch) => Promise<Service>
  readonly updateWorkspace: (patch: WorkspacePatch) => Promise<Workspace>
  readonly uploadFileToPresignedUrl: (upload: PresignedUpload, file: Blob | File) => Promise<void>
}
