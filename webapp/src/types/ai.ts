export interface ModelTrace {
  requestedModel: string
  effectiveModel: string
  fallbackUsed: boolean
  fallbackReason: string | null
}
