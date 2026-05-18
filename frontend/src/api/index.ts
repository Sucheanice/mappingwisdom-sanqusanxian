import axios from "axios"

const api = axios.create({ baseURL: "/api" })

api.interceptors.response.use(
  (response) => response,
  (error) => {
    console.error("API Error:", error?.response?.data?.detail || error.message)
    return Promise.reject(error)
  }
)

export interface ShpFileDetail {
  filename: string
  name: string
  related_files: string[]
  file_path: string
  file_size: number
}

export const shpApi = {
  listFiles(category = "") {
    return api.get("/v1/shp/list", { params: { category } })
  },
  uploadMultiple(formData: FormData) {
    return api.post("/v1/shp/upload-multiple", formData, {
      headers: { "Content-Type": "multipart/form-data" },
    })
  },
  getGeoJson(filename: string, category = "") {
    return api.get("/v1/shp", { params: { filename, category } })
  },
  listComplete(category = "") {
    return api.get("/v1/shp/list-complete", { params: { category } })
  },
  deleteFile(filename: string, category = "") {
    return api.delete(`/v1/shp/delete/${filename}`, { params: { category } })
  },
  clearAll() {
    return api.delete("/v1/shp/clear-all-uploads")
  },
  queryFields(filename: string, fieldName: string, fieldValue?: string, category = "") {
    return api.get("/v1/shp/query", {
      params: { filename, field_name: fieldName, field_value: fieldValue, category },
    })
  },
  fieldValues(filename: string, fieldName: string, category = "") {
    return api.get("/v1/shp/field-values", {
      params: { filename, field_name: fieldName, category },
    })
  },
  resolvePair(spaceA: string, spaceB: string) {
    return api.get("/v1/shp/resolve-pair", {
      params: { space_a: spaceA, space_b: spaceB },
    })
  },
}

export const qgisApi = {
  runAnalysis(payload: {
    task_type: string
    parameters: Record<string, any>
  }) {
    return api.post("/v1/qgis/run", payload)
  },
  getStatus(taskId: string) {
    return api.get(`/v1/qgis/status/${taskId}`)
  },
  getAlgorithms() {
    return api.get("/v1/qgis/algorithms")
  },
  getResults() {
    return api.get("/v1/qgis/results")
  },
  getResultGeoJson(filename: string) {
    return api.get(`/v1/qgis/results/${filename}`)
  },
  runSync(payload: {
    task_type: string
    parameters: Record<string, any>
  }) {
    return api.post("/v1/qgis/run-sync", payload)
  },
  clearResults() {
    return api.delete("/v1/qgis/results")
  },
  getAreaStats(filename: string) {
    return api.get(`/v1/qgis/results/${filename}/area-stats`)
  },
  downloadResult(filename: string) {
    return api.get(`/v1/qgis/results/${filename}/download`, { responseType: "blob" })
  },
  exportGeoJson(filename: string) {
    return api.get(`/v1/qgis/results/${filename}/export-geojson`, { responseType: "blob" })
  },
  runFullCrossDetect() {
    return api.post("/v1/qgis/full-cross-detect")
  },
  generateReport(payload: {
    result_files: string[]
    source_categories?: string[]
    target_categories?: string[]
    data_filenames?: string[]
    analysis_type?: string
  }) {
    return api.post("/v1/qgis/analysis-report", payload)
  },
  exportReport(payload: {
    report_name: string
    result_files: string[]
    report_json: Record<string, any>
  }) {
    return api.post("/v1/qgis/export-report", payload)
  },
  getExportHistory() {
    return api.get("/v1/qgis/export-history")
  },
  downloadExport(date: string, reportName: string) {
    return api.get("/v1/qgis/export-download", {
      params: { date, report_name: reportName },
      responseType: "blob",
    })
  },
}

export const qgisaiApi = {
  runAnalysis(payload: {
    task_type: string
    parameters: Record<string, any>
  }) {
    return api.post("/v1/qgisai/run", payload)
  },
  getStatus(taskId: string) {
    return api.get(`/v1/qgisai/status/${taskId}`)
  },
  getAlgorithms() {
    return api.get("/v1/qgisai/algorithms")
  },
  getResults() {
    return api.get("/v1/qgisai/results")
  },
  getResultGeoJson(filename: string) {
    return api.get(`/v1/qgisai/results/${filename}`)
  },
  runSync(payload: {
    task_type: string
    parameters: Record<string, any>
  }) {
    return api.post("/v1/qgisai/run-sync", payload)
  },
  clearResults() {
    return api.delete("/v1/qgisai/results")
  },
  getAreaStats(filename: string) {
    return api.get(`/v1/qgisai/results/${filename}/area-stats`)
  },
  downloadResult(filename: string) {
    return api.get(`/v1/qgisai/results/${filename}/download`, { responseType: "blob" })
  },
  exportGeoJson(filename: string) {
    return api.get(`/v1/qgisai/results/${filename}/export-geojson`, { responseType: "blob" })
  },
  runFullCrossDetect() {
    return api.post("/v1/qgisai/full-cross-detect")
  },
  generateReport(payload: {
    result_files: string[]
    source_categories?: string[]
    target_categories?: string[]
    data_filenames?: string[]
    analysis_type?: string
  }) {
    return api.post("/v1/qgisai/analysis-report", payload)
  },
  exportReport(payload: {
    report_name: string
    result_files: string[]
    report_json: Record<string, any>
  }) {
    return api.post("/v1/qgisai/export-report", payload)
  },
  getExportHistory() {
    return api.get("/v1/qgisai/export-history")
  },
  downloadExport(date: string, reportName: string) {
    return api.get("/v1/qgisai/export-download", {
      params: { date, report_name: reportName },
      responseType: "blob",
    })
  },
  agentChat(message: string, history: { role: string; content: string }[]) {
    return api.post("/v1/qgisai/agent-chat", { message, history }, { timeout: 310000 })
  },
}

export default api

export const aiApi = {
  chat(message: string, context = "") {
    return api.post("/v1/ai/chat", { message, context }, { timeout: 130000 })
  },
  generateReportNarrative(reportJson: Record<string, any>) {
    return api.post("/v1/ai/generate-report", { report_json: reportJson }, { timeout: 130000 })
  },
}
