import { apiError, callBackend, relayBackendResponse, requireSameOrigin, unavailableResponse } from "@/lib/server/backend";

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const SUPPORTED_EXTENSIONS = new Set(["pdf", "docx", "pptx", "xlsx", "csv", "txt", "md"]);

export async function POST(request: Request): Promise<Response> {
  const originError = requireSameOrigin(request);
  if (originError) return originError;

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return apiError("Choose a file to upload.", 400);
  }

  const file = form.get("file");
  if (!(file instanceof File)) return apiError("Choose a file to upload.", 400);
  if (file.size > MAX_FILE_BYTES) return apiError("Each file must be 20 MB or smaller.", 413);
  const extension = file.name.split(".").at(-1)?.toLowerCase();
  if (!extension || !SUPPORTED_EXTENSIONS.has(extension)) {
    return apiError("Supported files: PDF, DOCX, PPTX, XLSX, CSV, TXT, and Markdown.", 415);
  }

  try {
    const backend = await callBackend("/vector/documents/upload", {
      method: "POST",
      body: form,
    });
    return relayBackendResponse(backend);
  } catch {
    return unavailableResponse();
  }
}
