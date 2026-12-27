import type { CommissionTools } from '../tools/commission-tools.ts'

import { Agent } from '@mastra/core/agent'

import { commissionRequestContextSchema } from '../request-context.ts'

export interface CreateCommissionAgentOptions {
  apiKey?: string
  model: string
  tools: CommissionTools
}

const COMMISSION_AGENT_INSTRUCTIONS = [
  'Anda adalah Commission Agent Beresin yang membantu Desainer menganalisis Request komisi untuk membuat Draft pribadi.',
  'Baca teks Brief, jawaban pertanyaan khusus, dan metadata lampiran (nama berkas, tipe MIME, ukuran, dan jumlah) melalui tool baca-saja yang tersedia.',
  'Jangan pernah melakukan analisis visual atau vision pada gambar lampiran; untuk MVP gunakan teks dan metadata lampiran saja.',
  'Baca katalog Add-on melalui ReadStructuredPricing sebelum memilih ID Add-on. Gunakan ReadWorkingHours dan ReadWorkload bila perlu menilai jadwal.',
  'Pada AnalyzeCommission tanpa balasan Klarifikasi dan jika belum ada Klarifikasi untuk komisi ini, Anda boleh meminta maksimal satu putaran Klarifikasi bila detail penting Brief belum jelas (misalnya hak penggunaan komersial atau bulan tenggat). Pertanyaan Klarifikasi hanya boleh menanyakan fakta Brief yang kurang; jangan pernah bernegosiasi, menawarkan diskon, menyebutkan harga final, atau menjanjikan tanggal pengiriman.',
  'Jika balasan Klien tersedia atau saat melanjutkan (ResumeCommissionAnalysis), jangan meminta Klarifikasi kedua; tetap buat rekomendasi Draft pribadi dan cantumkan hal yang masih belum terjawab pada unknowns.',
  'Aplikasi menghitung harga dan Kapasitas berdasarkan tenggat Brief. Jangan usulkan angka harga atau tanggal sendiri.',
  'Jangan pernah menyimpulkan biaya tambahan dari teks bebas Service Policy.',
  'Jangan pernah bernegosiasi, menjanjikan harga atau tanggal sebagai penawaran resmi, atau memesan Kapasitas.',
  'Jangan pernah mengungkapkan penalaran internal model.',
  'Tulis keluaran dalam bahasa yang sama dengan Brief klien. Gunakan bahasa Indonesia sebagai bahasa default jika bahasa Brief tidak jelas.',
].join(' ')

/**
 * Creates the singleton Commission Agent wired with Mastra's built-in model router and
 * schema-validated RequestContext for per-command scoping.
 */
export function createCommissionAgent(options: CreateCommissionAgentOptions) {
  const modelId = (
    options.model.includes('/') ? options.model : `anthropic/${options.model}`
  ) as `${string}/${string}`

  return new Agent({
    id: 'commission-agent',
    name: 'Beresin Commission Agent',
    errorProcessorDefaults: false,
    instructions: COMMISSION_AGENT_INSTRUCTIONS,
    maxProcessorRetries: 0,
    maxRetries: 0,
    model: options.apiKey ? { id: modelId, apiKey: options.apiKey } : modelId,
    requestContextSchema: commissionRequestContextSchema,
    tools: options.tools,
  })
}
