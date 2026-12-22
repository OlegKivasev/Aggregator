import { getVideoScanRegion } from "./nomenclature-scan-region.js";
import {
  adaptiveLocalThreshold,
  enhanceContrastAndSharpen,
  getNativeBarcodeDetector,
  upscaleForScan,
} from "./barcode-filters.js?v=flow-scan-4";

let decoderModule;

class ScannerLoadError extends Error {
  constructor() {
    super("Scanner library could not be loaded");
    this.name = "ScannerLoadError";
  }
}

const createReader = async () => {
  decoderModule ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = new URL("./vendor/zxing-browser.min.js?v=0.2.1", import.meta.url).href;
    script.async = true;
    const finish = (failed) => {
      clearTimeout(timeout);
      script.onload = null;
      script.onerror = null;
      const Reader = window.ZXingBrowser?.BrowserMultiFormatReader;
      if (failed || typeof Reader !== "function") {
        script.remove();
        reject(new ScannerLoadError());
      } else {
        resolve(Reader);
      }
    };
    const timeout = setTimeout(() => finish(true), 15_000);
    script.onload = () => finish(false);
    script.onerror = () => finish(true);
    document.head.append(script);
  }).catch((error) => {
    decoderModule = undefined;
    throw error;
  });
  const Reader = await decoderModule;
  // DecodeHintType: POSSIBLE_FORMATS = 2, TRY_HARDER = 3 in pinned @zxing/library 0.23.0.
  // Restricting to warehouse/retail barcode formats speeds up scanning and avoids false reads.
  const BF = window.ZXingBrowser?.BarcodeFormat;
  const possibleFormats = BF
    ? [
      BF.EAN_13, BF.EAN_8, BF.CODE_128, BF.CODE_39, BF.CODE_93,
      BF.UPC_A, BF.UPC_E, BF.ITF, BF.QR_CODE, BF.DATA_MATRIX, BF.CODABAR,
    ].filter((v) => typeof v === "number")
    : [7, 6, 4, 2, 3, 14, 15, 8, 11, 5, 1];
  return new Reader(new Map([[2, possibleFormats], [3, true]]), {
    delayBetweenScanAttempts: 120,
    delayBetweenScanSuccess: 450,
  });
};

const stopTracks = (stream) => stream?.getTracks().forEach((track) => track.stop());
const stopControls = (controls) => {
  // Some devices return an asynchronous stop while switching off the torch.
  try { void Promise.resolve(controls?.stop()).catch(() => {}); } catch { /* Tracks are also stopped directly. */ }
};

const RETRYABLE_SCAN_ERRORS = new Set(["NotFoundException", "ChecksumException", "FormatException"]);

const isRetryableScanError = (error) => {
  const kind = error?.getKind?.() || error?.name || "";
  return RETRYABLE_SCAN_ERRORS.has(kind);
};

export function decodeCanvasWithRotation(canvas, decode, rotatedCanvas, rotatedDrawing) {
  try {
    return decode(canvas);
  } catch (error) {
    if (!isRetryableScanError(error) || !rotatedCanvas || !rotatedDrawing || canvas.width <= 1 || canvas.height <= 1) {
      throw error;
    }
    // @zxing/browser 0.2.1 HTMLCanvasElementLuminanceSource.rotate() swaps pixel buffer
    // dimensions without updating LuminanceSource width/height, breaking vertical 1D barcodes
    // on rectangular frames. Rotating the canvas explicitly gives ZXing exact swapped dimensions.
    if (rotatedCanvas.width !== canvas.height) rotatedCanvas.width = canvas.height;
    if (rotatedCanvas.height !== canvas.width) rotatedCanvas.height = canvas.width;
    rotatedDrawing.setTransform(1, 0, 0, 1, 0, 0);
    rotatedDrawing.translate(rotatedCanvas.width, 0);
    rotatedDrawing.rotate(Math.PI / 2);
    rotatedDrawing.drawImage(canvas, 0, 0);
    return decode(rotatedCanvas);
  }
}

export function decodeCanvasWithFilters(canvas, decode, {
  rotatedCanvas,
  rotatedDrawing,
  filterCanvas,
  filterDrawing,
  filterMode = "all", // "upscale" | "contrast" | "adaptive" | "all"
} = {}) {
  try {
    return decodeCanvasWithRotation(canvas, decode, rotatedCanvas, rotatedDrawing);
  } catch (rawError) {
    if (!isRetryableScanError(rawError) || !filterCanvas || !filterDrawing || canvas.width <= 1 || canvas.height <= 1) {
      throw rawError;
    }
    const passes = filterMode === "upscale"
      ? [upscaleForScan]
      : filterMode === "contrast"
        ? [enhanceContrastAndSharpen]
        : filterMode === "adaptive"
          ? [adaptiveLocalThreshold]
          : [upscaleForScan, enhanceContrastAndSharpen, adaptiveLocalThreshold];

    let lastError = rawError;
    for (const applyFilter of passes) {
      if (!applyFilter(canvas, filterCanvas, filterDrawing)) continue;
      try {
        return decodeCanvasWithRotation(filterCanvas, decode, rotatedCanvas, rotatedDrawing);
      } catch (err) {
        if (!isRetryableScanError(err)) throw err;
        lastError = err;
      }
    }
    throw lastError;
  }
}

const restrictReaderToViewfinder = (reader, video, viewfinder, { isPaused, nativeDetector, onNativeResult } = {}) => {
  const canvas = document.createElement("canvas");
  const drawing = canvas.getContext("2d", { willReadFrequently: true });
  if (!drawing) throw new Error("Scanner canvas is unavailable");
  const rotatedCanvas = document.createElement("canvas");
  const rotatedDrawing = rotatedCanvas.getContext("2d", { willReadFrequently: true });
  const filterCanvas = document.createElement("canvas");
  const filterDrawing = filterCanvas.getContext("2d", { willReadFrequently: true });
  const nativeCanvas = nativeDetector ? document.createElement("canvas") : null;
  const nativeDrawing = nativeCanvas?.getContext("2d") || null;
  let nativeInFlight = false;
  let frameTick = 0;

  const decode = reader.decodeFromCanvas.bind(reader);
  reader.decodeFromCanvas = () => {
    if (isPaused?.()) return undefined;
    const frame = viewfinder.getBoundingClientRect();
    const style = getComputedStyle(viewfinder);
    const left = parseFloat(style.borderLeftWidth) || 0;
    const top = parseFloat(style.borderTopWidth) || 0;
    const right = parseFloat(style.borderRightWidth) || 0;
    const bottom = parseFloat(style.borderBottomWidth) || 0;
    const region = getVideoScanRegion(video.videoWidth, video.videoHeight, video.getBoundingClientRect(), {
      left: frame.left + left, top: frame.top + top,
      width: frame.width - left - right, height: frame.height - top - bottom,
    });
    if (canvas.width !== (region?.width ?? 1)) canvas.width = region?.width ?? 1;
    if (canvas.height !== (region?.height ?? 1)) canvas.height = region?.height ?? 1;
    if (region) {
      // Read the live video's current dimensions, including after rotation;
      // ZXing's original full-frame capture canvas retains its initial size.
      drawing.drawImage(video, region.x, region.y, region.width, region.height, 0, 0, region.width, region.height);
    } else {
      // During layout changes an empty frame must never fall back to the full image.
      drawing.fillStyle = "white";
      drawing.fillRect(0, 0, canvas.width, canvas.height);
      return decode(canvas);
    }

    // Parallel native BarcodeDetector fast-path (hardware ML Kit on Android Chrome)
    if (nativeDetector && nativeCanvas && nativeDrawing && !nativeInFlight && onNativeResult) {
      nativeInFlight = true;
      if (nativeCanvas.width !== canvas.width) nativeCanvas.width = canvas.width;
      if (nativeCanvas.height !== canvas.height) nativeCanvas.height = canvas.height;
      nativeDrawing.drawImage(canvas, 0, 0);
      void nativeDetector.detect(nativeCanvas)
        .then((codes) => {
          nativeInFlight = false;
          if (isPaused?.()) return;
          const rawValue = codes?.find((c) => typeof c?.rawValue === "string" && c.rawValue.trim())?.rawValue;
          if (rawValue) onNativeResult(rawValue);
        })
        .catch(() => {
          nativeInFlight = false;
        });
    }

    // Rotate through 3 complementary enhancement passes across frames:
    // 0: 1.5x bicubic upscale (small dense thermal-printer labels)
    // 1: contrast stretch + sharpen (faded / slightly blurry labels)
    // 2: adaptive local threshold (flashlight glare / uneven shadows)
    const FILTER_MODES = ["upscale", "contrast", "adaptive"];
    const filterMode = FILTER_MODES[frameTick++ % FILTER_MODES.length];
    return decodeCanvasWithFilters(canvas, decode, {
      rotatedCanvas,
      rotatedDrawing,
      filterCanvas,
      filterDrawing,
      filterMode,
    });
  };
};

const cameraErrorMessage = (error) => {
  if (error?.name === "ScannerLoadError") {
    return "Не удалось загрузить сканер. Обновите страницу и повторите попытку.";
  }
  if (error?.name === "CameraPreviewError") {
    return "Камера подключена, но браузер не показал изображение. Повторите запуск.";
  }
  if (error?.name === "NotAllowedError" || error?.name === "SecurityError") {
    return "Нет доступа к камере. Разрешите его в настройках браузера.";
  }
  if (error?.name === "NotFoundError" || error?.name === "OverconstrainedError") {
    return "Камера не найдена. Попробуйте другое устройство.";
  }
  if (error?.name === "NotReadableError") {
    return "Камера недоступна. Закройте другие приложения, использующие камеру, и повторите попытку.";
  }
  return "Не удалось запустить сканирование. Повторите попытку.";
};

let controller;

function getController() {
  if (controller) return controller;
  const preview = document.querySelector("#nomenclature-preview");
  const stopButton = document.querySelector("#nomenclature-stop");
  const torchButton = document.querySelector("#nomenclature-torch");
  const stage = preview?.querySelector(".nomenclature-camera-stage");
  const viewfinder = preview?.querySelector(".nomenclature-viewfinder");
  const cameraTitle = document.querySelector("#nomenclature-camera-title");
  const cameraHint = document.querySelector("#nomenclature-camera-hint");
  const cameraFeedback = document.querySelector("#nomenclature-camera-feedback");
  let video = document.querySelector("#nomenclature-video");
  const defaultTitle = cameraTitle?.textContent ?? "Сканирование";
  const defaultHintHtml = cameraHint?.innerHTML ?? "";

  if (!preview || !stopButton || !torchButton || !stage || !viewfinder || !cameraFeedback || !video) {
    return {
      isBusy: () => false,
      start: async (options) => {
        options?.onFeedback?.("Сканер камеры недоступен на этой странице.", "error");
      },
      cancel: () => {},
    };
  }

  let busy = false;
  let generation = 0;
  let stream;
  let controls;
  let cameraMode = false;
  let continuousMode = false;
  let paused = false;
  let wakeLock = null;
  let torchEnabled = false;
  let torchChanging = false;
  let orientationSession;
  let session = null;

  const acquireWakeLock = async () => {
    try {
      if (navigator.wakeLock?.request) {
        wakeLock = await navigator.wakeLock.request("screen");
      }
    } catch { /* Wake Lock may be unavailable or denied. */ }
  };

  const releaseWakeLock = () => {
    const lock = wakeLock;
    wakeLock = null;
    if (lock) {
      try { void lock.release().catch(() => {}); } catch { /* Ignore */ }
    }
  };

  const leaveScannerFullscreen = () => {
    if (document.fullscreenElement === stage) void document.exitFullscreen().catch(() => {});
  };

  const lockOrientation = async () => {
    const orientation = window.screen.orientation;
    if (!window.matchMedia("(pointer: coarse)").matches || typeof orientation?.lock !== "function") return;
    const nextOrientation = { lockRequested: false };
    const type = orientation.type;
    orientationSession = nextOrientation;
    try {
      if (!document.fullscreenElement && document.fullscreenEnabled && stage.requestFullscreen) {
        await stage.requestFullscreen();
      }
      if (orientationSession !== nextOrientation) {
        if (!orientationSession) leaveScannerFullscreen();
        return;
      }
      nextOrientation.ownsFullscreen = document.fullscreenElement === stage;
      nextOrientation.lockRequested = true;
      await orientation.lock(type);
    } catch {
      if (orientationSession === nextOrientation) {
        nextOrientation.lockRequested = false;
        leaveScannerFullscreen();
      }
    }
  };

  const paintTorch = (available) => {
    torchButton.disabled = !available || torchChanging;
    torchButton.setAttribute("aria-pressed", String(torchEnabled));
    const label = available ? (torchEnabled ? "Выключить фонарик" : "Включить фонарик") : "Фонарик недоступен";
    torchButton.setAttribute("aria-label", label);
    torchButton.title = label;
  };

  const setFeedback = (message, tone = "notice", targetSession = session) => {
    targetSession?.onFeedback?.(message, tone);
    cameraFeedback.textContent = preview.open ? message : "";
  };

  const setBusy = (value, targetSession = session) => {
    busy = value;
    stopButton.hidden = !value;
    targetSession?.onBusyChange?.(value);
  };

  const stop = () => {
    const activeSession = session;
    const returnFocus = cameraMode && !document.hidden && (activeSession?.canReturnFocus ? activeSession.canReturnFocus() : true);
    const focusTarget = activeSession?.returnFocusTo;
    generation += 1;
    if (orientationSession) {
      if (orientationSession.lockRequested) {
        try { window.screen.orientation.unlock?.(); } catch { /* The page may already be inactive. */ }
      }
      orientationSession = undefined;
      leaveScannerFullscreen();
    }
    stopControls(controls);
    controls = undefined;
    stopTracks(stream);
    stream = undefined;
    releaseWakeLock();
    torchEnabled = false;
    torchChanging = false;
    paintTorch(false);
    video.pause();
    video.srcObject = null;
    session = null;
    paused = false;
    continuousMode = false;
    preview.classList.remove("is-continuous", "is-paused");
    if (cameraTitle) cameraTitle.textContent = defaultTitle;
    if (cameraHint) cameraHint.innerHTML = defaultHintHtml;
    setBusy(false, activeSession);
    cameraMode = false;
    if (preview.open) preview.close();
    cameraFeedback.textContent = "";
    activeSession?.onStop?.();
    if (returnFocus && focusTarget?.isConnected) focusTarget.focus({ preventScroll: true });
  };

  const current = (attempt) => attempt === generation && !document.hidden && (session?.isActive ? session.isActive() : true);

  const changeTorch = async (enabled, attempt = generation, scannerControls = controls) => {
    if (!current(attempt) || typeof scannerControls?.switchTorch !== "function") return;
    torchChanging = true;
    paintTorch(true);
    try {
      await scannerControls.switchTorch(enabled);
      if (current(attempt) && controls === scannerControls) torchEnabled = enabled;
    } catch {
      // Torch failure must not interrupt recognition or disable the camera.
      if (current(attempt) && controls === scannerControls) {
        setFeedback("Не удалось переключить фонарик. Сканирование продолжается.");
      }
    } finally {
      if (current(attempt) && controls === scannerControls) {
        torchChanging = false;
        paintTorch(true);
      } else stopControls(scannerControls);
    }
  };

  const cancel = () => {
    if (!busy) return;
    const activeSession = session;
    stop();
    activeSession?.onCancel?.();
  };

  const start = async (options = {}) => {
    if (busy) return;
    if (options.isActive && !options.isActive()) return;
    if (!window.isSecureContext) {
      options.onFeedback?.("Для доступа к камере откройте агрегатор по HTTPS.", "error");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      options.onFeedback?.("Этот браузер не поддерживает доступ к камере. Откройте другой браузер.", "error");
      return;
    }
    stop();
    session = options;
    continuousMode = Boolean(options.continuous);
    paused = false;
    preview.classList.toggle("is-continuous", continuousMode);
    preview.classList.remove("is-paused");
    if (cameraTitle && options.title) cameraTitle.textContent = options.title;
    if (cameraHint && typeof options.hint === "string") cameraHint.textContent = options.hint;
    options.onBeforeStart?.();
    setBusy(true, session);
    const attempt = generation;
    const handle = {
      stage,
      preview,
      isPaused: () => paused,
      pause: () => {
        if (!current(attempt)) return;
        paused = true;
        preview.classList.add("is-paused");
      },
      resume: () => {
        if (!current(attempt)) return;
        paused = false;
        preview.classList.remove("is-paused");
      },
      setFeedback: (msg, tone = "notice") => {
        if (!current(attempt)) return;
        setFeedback(msg, tone);
      },
      stop: () => {
        if (attempt === generation) cancel();
      },
    };
    options.onOpen?.(handle);
    // Late cleanup from a cancelled camera startup must not detach a newer stream.
    const cameraVideo = video.cloneNode();
    video.replaceWith(cameraVideo);
    video = cameraVideo;
    cameraVideo.muted = true;
    cameraVideo.defaultMuted = true;
    cameraVideo.playsInline = true;
    cameraVideo.autoplay = true;
    cameraMode = true;
    preview.showModal();
    if (continuousMode) {
      void acquireWakeLock();
    } else {
      void lockOrientation();
    }
    stopButton.focus({ preventScroll: true });
    if (options.skipCamera) {
      setFeedback("Режим без камеры активен.");
      options.onReady?.(handle);
      return;
    }
    setFeedback("Запускаем камеру. Разрешите доступ, если браузер его запросит.");
    try {
      const acquired = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
      });
      if (!current(attempt)) {
        stopTracks(acquired);
        return;
      }
      stream = acquired;
      // Enable continuous autofocus and exposure when supported by the phone camera
      for (const track of acquired.getVideoTracks()) {
        try {
          const caps = typeof track.getCapabilities === "function" ? track.getCapabilities() : null;
          const advanced = [];
          if (Array.isArray(caps?.focusMode) && caps.focusMode.includes("continuous")) {
            advanced.push({ focusMode: "continuous" });
          }
          if (Array.isArray(caps?.exposureMode) && caps.exposureMode.includes("continuous")) {
            advanced.push({ exposureMode: "continuous" });
          }
          if (advanced.length && typeof track.applyConstraints === "function") {
            void track.applyConstraints({ advanced }).catch(() => {});
          }
        } catch { /* Optional camera enhancements */ }
        track.addEventListener("ended", () => {
          if (!current(attempt)) return;
          const activeSession = session;
          stop();
          activeSession?.onFeedback?.("Камера отключилась. Запустите сканирование ещё раз.", "error");
        });
      }
      cameraVideo.srcObject = acquired;
      try {
        await cameraVideo.play();
      } catch {
        const error = new Error("Camera preview could not be played");
        error.name = "CameraPreviewError";
        throw error;
      }
      if (!current(attempt)) return;
      setFeedback("Камера включена. Подготавливаем сканирование…");
      const [reader, nativeDetector] = await Promise.all([
        createReader(),
        getNativeBarcodeDetector(),
      ]);
      if (!current(attempt)) return;
      const deliverDecodedText = (text, scannerControls) => {
        if (!current(attempt) || paused) return;
        const activeSession = session;
        if (continuousMode) {
          activeSession?.onResult?.(text, handle);
        } else {
          stopControls(scannerControls || controls);
          stop();
          activeSession?.onResult?.(text);
        }
      };
      restrictReaderToViewfinder(reader, cameraVideo, viewfinder, {
        isPaused: () => paused,
        nativeDetector,
        onNativeResult: (text) => deliverDecodedText(text, controls),
      });
      const started = await reader.decodeFromStream(acquired, cameraVideo, (result, error, scannerControls) => {
        if (!current(attempt)) {
          stopControls(scannerControls);
          return;
        }
        if (paused) return;
        if (result) {
          deliverDecodedText(result.getText(), scannerControls);
        } else if (error && !["NotFoundException", "ChecksumException", "FormatException"].includes(error.getKind?.())) {
          if (continuousMode) return;
          stopControls(scannerControls);
          const activeSession = session;
          stop();
          activeSession?.onFeedback?.("Не удалось прочитать кадр камеры. Повторите попытку.", "error");
        }
      });
      if (!current(attempt)) {
        stopControls(started);
        return;
      }
      controls = started;
      setFeedback(
        continuousMode
          ? "Наведите камеру на штрихкод — камера останется включённой."
          : "Наведите камеру на код и держите телефон неподвижно до распознавания.",
      );
      paintTorch(typeof started.switchTorch === "function");
      await changeTorch(true, attempt, started);
      if (current(attempt)) options.onReady?.(handle);
    } catch (error) {
      if (!current(attempt)) return;
      const activeSession = session;
      if (continuousMode && activeSession?.allowManualOnCameraError) {
        setFeedback(`${cameraErrorMessage(error)} Можно ввести штрихкод вручную.`, "error");
        activeSession?.onCameraError?.(error, handle);
        return;
      }
      stop();
      activeSession?.onFeedback?.(cameraErrorMessage(error), "error");
    }
  };

  document.addEventListener("fullscreenchange", () => {
    if (orientationSession?.ownsFullscreen && orientationSession.lockRequested && document.fullscreenElement !== stage) cancel();
  });
  torchButton.addEventListener("click", () => { if (!torchChanging) void changeTorch(!torchEnabled); });
  stopButton.addEventListener("click", cancel);
  preview.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
  });
  preview.addEventListener("cancel", (event) => {
    event.preventDefault();
    cancel();
  });
  preview.addEventListener("close", () => {
    if (!preview.open && cameraMode) cancel();
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden) cancel(); });
  window.addEventListener("pagehide", cancel);

  controller = {
    isBusy: () => busy,
    start,
    cancel,
  };
  return controller;
}

export function openBarcodeScanner(options) {
  return getController().start(options);
}

export function cancelBarcodeScanner() {
  getController().cancel();
}
