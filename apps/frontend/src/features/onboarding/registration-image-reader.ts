import { createWorker, OEM, PSM, type Worker } from "tesseract.js";
import workerPath from "tesseract.js/dist/worker.min.js?url";
import corePath from "tesseract.js-core/tesseract-core-lstm.wasm.js?url";
import languagePath from "@tesseract.js-data/ind/4.0.0_best_int/ind.traineddata.gz?url";
import { readCooperativeCertificate, readRegistrationFields } from "./document-autofill";

export type RegistrationPhotoProgress = {
  stage: "preparing" | "reading" | "checking_table" | "retrying" | "extracting";
  percent?: number;
};

function cropRectangle(canvas: HTMLCanvasElement, left: number, top: number, width: number, height: number) {
  return {
    left: Math.round(canvas.width * left),
    top: Math.round(canvas.height * top),
    width: Math.max(1, Math.round(canvas.width * width)),
    height: Math.max(1, Math.round(canvas.height * height))
  };
}

function magnifyTable(canvas: HTMLCanvasElement, rectangle: ReturnType<typeof cropRectangle>, filter = "none") {
  const table = document.createElement("canvas");
  const { left, top, width, height } = rectangle;
  table.width = width * 2;
  table.height = height * 2;
  const context = table.getContext("2d");
  if (!context) return null;
  context.filter = filter;
  context.drawImage(canvas, left, top, width, height, 0, 0, table.width, table.height);
  return table;
}

function completeCertificate(fields: ReturnType<typeof readCooperativeCertificate>) {
  return Boolean(fields.cooperativeNik && fields.tenantName && fields.registrationNo && fields.address);
}

export async function readRegistrationPhoto(file: File, kind: Parameters<typeof readRegistrationFields>[0], {
  signal, onProgress
}: { signal: AbortSignal; onProgress: (progress: RegistrationPhotoProgress) => void }) {
  signal.throwIfAborted();
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  try {
    const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Image canvas unavailable");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }
  signal.throwIfAborted();
  const langPath = new URL(".", new URL(languagePath, window.location.href)).href;
  let stage: RegistrationPhotoProgress["stage"] = "preparing";
  const worker = await new Promise<Worker>((resolve, reject) => {
    void createWorker("ind", OEM.LSTM_ONLY, {
      workerPath, corePath, langPath, workerBlobURL: false, cacheMethod: "none", errorHandler: reject,
      logger: ({ status, progress }) => {
        if (!signal.aborted && status === "recognizing text" && Number.isFinite(progress)) {
          onProgress({ stage, percent: Math.round(Math.max(0, Math.min(1, progress)) * 100) });
        }
      }
    }).then(resolve, reject);
  });
  let abort: () => void = () => {};
  const stopped = new Promise<never>((_, reject) => { abort = () => reject(signal.reason); });
  signal.addEventListener("abort", abort, { once: true });
  const recognize = async (image: HTMLCanvasElement, next: RegistrationPhotoProgress["stage"], options?: Parameters<Worker["recognize"]>[1]) => {
    signal.throwIfAborted();
    stage = next;
    onProgress({ stage, percent: 0 });
    return (await Promise.race([worker.recognize(image, options), stopped])).data.text;
  };
  const setMode = (mode: PSM) => Promise.race([worker.setParameters({ tessedit_pageseg_mode: mode }), stopped]);
  const readHeader = () => recognize(canvas, "reading", { rectangle: cropRectangle(canvas, 0.25, 0.18, 0.55, 0.18) });
  try {
    signal.throwIfAborted();
    const cooperative = kind === "cooperative";
    const landscapeCooperative = cooperative && canvas.width > canvas.height;
    await setMode(cooperative ? PSM.SPARSE_TEXT : PSM.SINGLE_BLOCK);
    // A labeled 13-digit NIK lets us recognize this certificate layout before scanning the whole photo.
    const header = landscapeCooperative ? await readHeader() : "";
    let headerNik = readRegistrationFields("cooperative", header).cooperativeNik;
    if (headerNik) {
      const table = magnifyTable(canvas, cropRectangle(canvas, 0.1645, 0.344, 0.5633, 0.288));
      if (table) {
        await setMode(PSM.SINGLE_BLOCK);
        const rows = await recognize(table, "checking_table");
        const fields = readCooperativeCertificate(rows, header);
        if (completeCertificate(fields)) {
          if (fields.province && fields.city) return fields;
          await setMode(PSM.SPARSE_TEXT);
          return { ...readCooperativeCertificate(rows, await recognize(canvas, "reading")), cooperativeNik: headerNik };
        }
        await setMode(PSM.SPARSE_TEXT);
      }
    }
    const first = await recognize(canvas, "reading");
    const isCertificate = cooperative && (Boolean(headerNik) || /nomor\s+induk\s+koperasi/i.test(first));
    const firstFields = readRegistrationFields(kind, first);
    if (isCertificate && !landscapeCooperative && !firstFields.cooperativeNik) {
      headerNik = readRegistrationFields(kind, await readHeader()).cooperativeNik;
    }
    let fields = isCertificate ? readCooperativeCertificate(first) : firstFields;
    if (headerNik) fields.cooperativeNik = headerNik;
    const complete = () => kind === "ktp" ? Boolean(fields.adminName && fields.nik)
      : Boolean(fields.tenantName && fields.registrationNo && fields.address && fields.province && fields.city
        && (!isCertificate || fields.cooperativeNik));
    if (complete()) return fields;
    if (isCertificate) {
      // The certificate's center table excludes decorative borders, seals and the QR code.
      const table = magnifyTable(canvas, cropRectangle(canvas, 0.19, 0.29, 0.75, 0.31), "grayscale(1) contrast(1.5)");
      if (table) {
        await setMode(PSM.SINGLE_BLOCK);
        const certificateRows = await recognize(table, "checking_table");
        onProgress({ stage: "extracting" });
        fields = readCooperativeCertificate(certificateRows, first);
        if (headerNik) fields.cooperativeNik = headerNik;
        if (complete()) return fields;
      }
    }

    await setMode(cooperative ? PSM.SINGLE_BLOCK : PSM.SPARSE_TEXT);
    const retry = await recognize(canvas, "retrying");
    onProgress({ stage: "extracting" });
    if (!isCertificate) return readRegistrationFields(kind, first, retry);
    const fallback = readCooperativeCertificate(retry);
    return {
      cooperativeNik: fields.cooperativeNik ?? fallback.cooperativeNik,
      tenantName: fields.tenantName ?? fallback.tenantName,
      registrationNo: fields.registrationNo ?? fallback.registrationNo,
      address: fields.address ?? fallback.address,
      province: fields.province ?? fallback.province,
      city: fields.city ?? fallback.city
    };
  } finally {
    signal.removeEventListener("abort", abort);
    await worker.terminate();
  }
}
