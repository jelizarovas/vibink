(() => {
  if (globalThis.__VIBINK__) return;

  const {
    createSerialQueue,
    sameOwner,
  } = globalThis.__VIBINK_LIFECYCLE__;
  const {
    clonePlainData,
    enqueueMicrotask,
    randomUuid,
  } = globalThis.__VIBINK_COMPAT__;
  const selectionTracker = globalThis.__VIBINK_SELECTION__.createSelectionTracker();
  const localMetrics = globalThis.__VIBINK_PERFORMANCE__.createMetrics();
  const inkCache = globalThis.__VIBINK_PERFORMANCE__.createInkCache(() => document.createElement("canvas"));
  const SELECTION_COLOR = "#8b5cf6";
  let viewportControls = null;
  const anchors = globalThis.__VIBINK_ANCHORS__.create({
    locate: deepestElementFromPoint, start: annotationStart, end: annotationEnd, map: mapAnnotationGeometry, bounds: annotationBounds,
  });

  const TOOL_META = {
    hand: { label: "Interact with page", shortLabel: "Interact", icon: "hand", shortcut: "C" },
    select: { label: "Select component, area or annotation", shortLabel: "Select", icon: "select", shortcut: "V" },
    pen: { label: "Draw freehand", shortLabel: "Pen", icon: "pen", shortcut: "A" },
    highlighter: { label: "Highlight", shortLabel: "Highlight", icon: "highlighter", shortcut: "S" },
    arrow: { label: "Draw arrow", shortLabel: "Arrow", icon: "arrow", shortcut: "Z" },
    rectangle: { label: "Draw shape; click again for shape options", shortLabel: "Shape", icon: "rectangle", shortcut: "X" },
    ellipse: { label: "Draw circle or ellipse", shortLabel: "Circle", icon: "ellipse", shortcut: "Shift+X" },
    text: { label: "Add text note", shortLabel: "Text", icon: "text", shortcut: "G" },
    ruler: { label: "Measure CSS-pixel distance", shortLabel: "Ruler", icon: "ruler", shortcut: "F" },
    eraser: { label: "Erase my annotations", shortLabel: "Eraser", icon: "eraser", shortcut: "D" },
  };
  // Keep actual bindings, visible hints and accessible shortcuts in sync.
  const TOOL_SHORTCUTS = new Map([
    ["q", "pen"], ["e", "eraser"], ["p", "pen"], ["shift+p", "highlighter"],
    ["h", "hand"], ["r", "ruler"], ["t", "text"], ["shift+o", "ellipse"],
    ...Object.entries(TOOL_META).map(([tool, meta]) => [meta.shortcut.toLowerCase(), tool]),
  ]);
  const MAX_ANNOTATIONS = 200;
  const MAX_POINTS = 400;
  const MAX_DIAGNOSTICS = 30;
  const MAX_ASSISTANT_OVERLAYS = 4;
  const MAX_ASSISTANT_OVERLAY_BYTES = 1024 * 1024;
  const MAX_AREA_TARGETS = 12;
  const SELECT_DRAG_THRESHOLD_PX = 8;
  const INK_CLICK_SLOP_PX = 3;
  const ASSISTANT_COLORS = ["#2dd4bf", "#38bdf8", "#a78bfa", "#fbbf24", "#fb7185", "#84cc16"];
  const DRAWING_TOOLS = new Set(["pen", "highlighter", "arrow", "rectangle", "ellipse", "text", "ruler", "eraser"]);
  const STYLUS_TOOLS = new Set(["select", ...DRAWING_TOOLS]);
  const PEN_MOUSE_COMPATIBILITY_WINDOW_MS = 900;
  const MIN_POINT_DISTANCE_PX = 0.75;
  const CSS_DRAFT_FIELDS = {
    paddingPx: { label: "Padding", min: 0, max: 96, step: 1 },
    marginPx: { label: "Margin", min: -48, max: 96, step: 1 },
    borderRadiusPx: { label: "Radius", min: 0, max: 64, step: 1 },
    borderWidthPx: { label: "Border", min: 0, max: 12, step: 1 },
    gapPx: { label: "Gap", min: 0, max: 64, step: 1 },
  };
  const MAX_CLASS_HINTS = 8;
  const MAX_PARENT_PATH = 4;
  const CSS_DRAFT_PUBLISH_MS = 300;
  const TARGET_STYLE_KEYS = [
    ["display", 30],
    ["position", 30],
    ["boxSizing", 30],
    ["width", 40],
    ["height", 40],
    ["color", 40],
    ["backgroundColor", 40],
    ["border", 80],
    ["borderRadius", 40],
    ["fontFamily", 80],
    ["fontSize", 30],
    ["fontWeight", 30],
    ["lineHeight", 30],
    ["padding", 60],
    ["margin", 60],
    ["gap", 30],
    ["alignItems", 30],
    ["justifyContent", 30],
  ];
  const PNG_DATA_URL_PREFIX = "data:image/png;base64,";
  const STORAGE_POSITION = "vibink.toolbar";
  const COLOR_DEFAULTS = { pen: "#38bdf8", highlighter: "#facc15", arrow: "#ef4444", rectangle: "#a78bfa", text: "#ffffff", ruler: "#34d399" };
  const toolColors = { ...COLOR_DEFAULTS };
  const changedToolColors = new Set();
  const WIDTH_DEFAULTS = { pen: 3, highlighter: 14, arrow: 3 };
  const toolWidths = { ...WIDTH_DEFAULTS };
  const changedToolWidths = new Set();
  const widthKey = tool => `vibink.width.${tool}`;
  let colorTool = "pen";
  const colorKey = tool => `vibink.color.${tool}`;
  const coloredTool = tool => tool === "ellipse" ? "rectangle" : Object.hasOwn(COLOR_DEFAULTS, tool) ? tool : null;
  const colorForTool = tool => toolColors[coloredTool(tool) || colorTool];
  const PAGE_INSTANCE_ID = randomUuid();
  const DEFAULT_STATUS = "Select or annotate the page.";
  let walkthrough = null;
  let copyPreview = null;
  const DISCONNECTED_STATUS = "Waiting for the local bridge. Reconnecting automatically.";

  const state = {
    request: null,
    requestPreviewDraft: null,
    ownerReviewIntent: null,
    previewView: "preview",
    selectionStatus: "none",
    pendingSelectionInvalidation: false,
    enabled: false,
    tool: "hand",
    color: COLOR_DEFAULTS.pen,
    annotations: [],
    assistantAnnotations: [],
    assistantOverlays: [],
    activeProposal: null,
    activeCompletionRequest: null,
    selectedTarget: null,
    selectedElement: null,
    areaSelection: null,
    diagnostics: [],
    diagnosticsEnabled: false,
    history: [],
    redo: [],
    draft: null,
    completionAck: null,
    proposalResponse: null,
    cssDraftProposal: null,
    cssDraft: null,
    sequence: 1,
    contextRevision: 0,
    bridgeConnected: false,
    localOnly: false,
    assistantMessage: "",
    feedbackRevision: -1,
    captureDataUrl: null,
    pageInstanceId: PAGE_INSTANCE_ID,
    activationEpoch: 0,
  };

  const ICON_PATHS = {
    hand: "<path d='M8 11V6.5a1.5 1.5 0 0 1 3 0V10'/><path d='M11 10V5.5a1.5 1.5 0 0 1 3 0V10'/><path d='M14 10V7a1.5 1.5 0 0 1 3 0v5'/><path d='M8 10.5 6.8 9.3a1.6 1.6 0 0 0-2.3 2.2l4.1 6.1A4 4 0 0 0 12 19.5h2a5 5 0 0 0 5-5V10a1.5 1.5 0 0 0-3 0v2' />",
    select: "<path d='m5 4 10 8-5 1.4L8 18Z'/><path d='m13 14 4 5'/>",
    pen: "<path d='m4 20 4.2-1 9.9-9.9a2.1 2.1 0 0 0-3-3L5.2 16Z'/><path d='m13.8 7.4 3 3'/>",
    highlighter: "<path d='m5 15 7-7 4 4-7 7H5Z'/><path d='m14 6 4 4'/><path d='M4 20h10'/>",
    arrow: "<path d='M5 19 19 5'/><path d='M10 5h9v9'/>",
    rectangle: "<rect x='4' y='5' width='16' height='14' rx='2'/>",
    squareRectangle: "<rect x='4' y='5' width='16' height='14'/>",
    roundedRectangle: "<rect x='4' y='5' width='16' height='14' rx='5'/>",
    circle: "<circle cx='12' cy='12' r='8'/>",
    ellipse: "<ellipse cx='12' cy='12' rx='8' ry='6.5'/>",
    text: "<path d='M5 6h14'/><path d='M12 6v13'/><path d='M8 19h8'/>",
    ruler: "<path d='m5 17 12-12 3 3L8 20Z'/><path d='m13 7 2 2'/><path d='m10 10 2 2'/><path d='m7 13 2 2'/>",
    undo: "<path d='M9 7 5 11l4 4'/><path d='M6 11h7a5 5 0 0 1 5 5v1'/>",
    redo: "<path d='M15 7 19 11l-4 4'/><path d='M18 11H11a5 5 0 0 0-5 5v1'/>",
    stylus: "<path d='M7 17v4'/><path d='m12 4 8 8-8.5 8.5H7v-4.5Z'/><path d='m15 7 2 2'/>",
    diagnostics: "<path d='M12 4 3.5 19h17Z'/><path d='M12 9v4'/><path d='M12 16h.01'/>",
    snapshot: "<rect x='3' y='5' width='18' height='15' rx='2'/><path d='m8 5 1-2h6l1 2'/><circle cx='12' cy='12' r='3'/>",
    copyImage: "<rect x='8' y='8' width='13' height='13' rx='2'/><path d='M16 8V3H3v13h5'/>",
    download: "<path d='M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5'/>",
    recordArea: "<path d='M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5'/><circle cx='12' cy='12' r='4'/>",
    stopRecording: "<path d='M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5'/><rect x='8' y='8' width='8' height='8' fill='currentColor' stroke='none'/>",
    recordingReady: "<path d='M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M8 12l3 3 5-6'/>",
    info: "<circle cx='12' cy='12' r='9'/><path d='M12 11v6'/><path d='M12 7h.01'/>",
    suggest: "<path d='M9 18h6'/><path d='M10 21h4'/><path d='M8.5 15.5A6 6 0 1 1 15.5 15.5L14 17h-4Z'/>",
    css: "<path d='m8 7-4 5 4 5'/><path d='m16 7 4 5-4 5'/><path d='m14 4-4 16'/>",
    close: "<path d='m6 6 12 12'/><path d='m18 6-12 12'/>",
    approve: "<path d='m5 12 4 4L19 6'/>",
    reject: "<path d='m6 6 12 12'/><path d='m18 6-12 12'/>",
    resize: "<path d='M8 16 16 8'/><path d='M11 16h5v-5'/>",
    eraser: "<path d='m7 17-3-3 8.5-8.5a2.1 2.1 0 0 1 3 0l3 3a2.1 2.1 0 0 1 0 3L13 17Z'/><path d='M7 17h10'/><path d='m10 8 6 6'/>",
    bucket: "<path d='m4 11 7-7 8 8-7 7a2 2 0 0 1-3 0l-5-5a2 2 0 0 1 0-3Z'/><path d='m7 2 5 5M4 12h15'/><path d='M20 15s-2 2.5-2 4a2 2 0 0 0 4 0c0-1.5-2-4-2-4Z' fill='currentColor' stroke='none'/>",
  };

  function iconSvg(name) {
    return `<svg class="vb-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICON_PATHS[name] || ""}</svg>`;
  }

  function labeledControl({ className, attributes, icon, label }) {
    return `<button class="${className}" type="button" ${attributes}>${iconSvg(icon)}${label ? `<span class="vb-control-label">${label}</span>` : ""}</button>`;
  }

  function send(message) {
    if (state.localOnly) {
      if (!["VIBINK_VIDEO", "VIBINK_RECORDING", "VIBINK_CAPTURE"].includes(message.type)) {
        return Promise.resolve({ ok: false, error: "Local toolbar does not share with an agent." });
      }
      message = { ...message, localOnly: true };
    }
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: chrome.runtime.lastError.message });
            return;
          }
          resolve(response || { ok: false, error: "No response." });
        });
      } catch {
        resolve({ ok: false, error: "Reload this page to reconnect Vibink." });
      }
    });
  }

  function clamp(value, min = 0, max = 1) {
    const number = Number(value);
    if (!Number.isFinite(number)) return min;
    return Math.min(max, Math.max(min, number));
  }

  function redact(value, maxLength = 500) {
    const redacted = String(value ?? "")
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ")
      .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[redacted-email]")
      .replace(/\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/g, "[redacted-phone]")
      .replace(/\b\d{3}-\d{2}-\d{4}\b/g, "[redacted-id]")
      .replace(/\b[A-HJ-NPR-Z0-9]{17}\b/gi, "[redacted-vin]")
      .replace(/\b(?:bearer\s+)?[A-Za-z0-9_-]{28,}\b/gi, "[redacted-token]")
      .replace(/((?:password|secret|token|authorization|api[-_ ]?key)\s*[:=]\s*)\S+/gi, "$1[redacted]")
      .trim();
    return redacted.slice(0, Math.max(0, maxLength)).trim();
  }

  function safeAssistantPngDataUrl(value) {
    if (typeof value !== "string" || !value.startsWith(PNG_DATA_URL_PREFIX)) return "";
    const encoded = value.slice(PNG_DATA_URL_PREFIX.length);
    if (
      encoded.length < 12
      || encoded.length > Math.ceil(MAX_ASSISTANT_OVERLAY_BYTES / 3) * 4
      || encoded.length % 4 !== 0
      || !encoded.startsWith("iVBORw0KGgo")
      || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)
    ) return "";
    const padding = encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0;
    const bytes = (encoded.length / 4) * 3 - padding;
    return bytes <= MAX_ASSISTANT_OVERLAY_BYTES ? value : "";
  }

  function normalizeAssistantOverlay(overlay) {
    if (!overlay || typeof overlay !== "object") return null;
    const dataUrl = safeAssistantPngDataUrl(overlay.dataUrl);
    if (!dataUrl) return null;
    const expiresAt = Date.parse(overlay.expiresAt || "");
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return null;
    const width = clamp(overlay.width ?? 0.35, 0.02, 1);
    const height = clamp(overlay.height ?? 0.35, 0.02, 1);
    return {
      dataUrl,
      x: clamp(overlay.x ?? 0.1, 0, Math.max(0, 1 - width)),
      y: clamp(overlay.y ?? 0.1, 0, Math.max(0, 1 - height)),
      width,
      height,
      opacity: clamp(overlay.opacity ?? 1, 0.1, 1),
      fit: overlay.fit === "cover" ? "cover" : "contain",
      label: redact(overlay.label, 120),
      expiresAt: new Date(expiresAt).toISOString(),
    };
  }

  function safeProtocolId(value, prefix) {
    const idValue = String(value || "");
    return idValue.startsWith(prefix)
      && idValue.length <= 100
      && /^[A-Za-z0-9_-]+$/.test(idValue)
      ? idValue
      : "";
  }

  function normalizeAssistantProposal(proposal) {
    if (!proposal || typeof proposal !== "object") return null;
    const idValue = safeProtocolId(proposal.id, "proposal-");
    const expiresAt = Date.parse(proposal.expiresAt || "");
    const color = String(proposal.color || "").toLowerCase();
    const basedOnSequence = Number(proposal.basedOnSequence);
    if (
      !idValue
      || !Number.isFinite(expiresAt)
      || expiresAt <= Date.now()
      || !ASSISTANT_COLORS.includes(color)
      || !Number.isSafeInteger(basedOnSequence)
      || basedOnSequence < 0
    ) return null;
    const width = clamp(proposal.width, 0.05, 1);
    const height = clamp(proposal.height, 0.05, 1);
    return {
      id: idValue,
      label: redact(proposal.label, 120) || "Visual proposal",
      x: clamp(proposal.x, 0, Math.max(0, 1 - width)),
      y: clamp(proposal.y, 0, Math.max(0, 1 - height)),
      width,
      height,
      color,
      basedOnSequence,
      expiresAt: new Date(expiresAt).toISOString(),
    };
  }

  function normalizeCompletionRequest(request) {
    if (!request || typeof request !== "object") return null;
    const idValue = safeProtocolId(request.id, "completion-");
    const basedOnSequence = Number(request.basedOnSequence);
    if (!idValue || !Number.isSafeInteger(basedOnSequence) || basedOnSequence < 0) return null;
    return {
      id: idValue,
      basedOnSequence,
      message: redact(request.message, 200) || "Is this good enough?",
    };
  }

  function safeToken(value) {
    const token = String(value || "").trim();
    if (!token || token.length > 48) return "";
    if (/\d{7,}/.test(token) || /^[0-9]+$/.test(token)) return "";
    if (/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(token)) return "";
    if (!/^[A-Za-z_-][A-Za-z0-9_-]*$/.test(token)) return "";
    return token;
  }

  function classHint(value) {
    const text = redact(String(value || "").trim(), 80);
    if (!text || /\[redacted/i.test(text)) return "";
    if (/\s/.test(text) || /[<>"'`\\]/.test(text)) return "";
    return text;
  }

  function parentOf(node) {
    if (!(node instanceof Element)) return null;
    if (node.parentElement instanceof Element) return node.parentElement;
    const root = node.getRootNode?.();
    if (root instanceof ShadowRoot && root.host instanceof Element) return root.host;
    try {
      const frame = node.ownerDocument?.defaultView?.frameElement;
      if (frame instanceof Element) return frame;
    } catch {
      // Cross-origin frame access is expected to fail.
    }
    return null;
  }

  function labelledByText(element) {
    const ids = String(element.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean).slice(0, 3);
    if (!ids.length) return "";
    const root = element.getRootNode?.();
    const lookup = (id) => {
      try {
        if (root instanceof Document || root instanceof ShadowRoot) return root.getElementById(id);
      } catch {
        // Closed or cross-origin roots cannot be read.
      }
      return document.getElementById(id);
    };
    return redact(ids.map((id) => String(lookup(id)?.textContent || "").trim()).filter(Boolean).join(" "), 80);
  }

  function isVibinkOverlayNode(element) {
    return element === host || Boolean(element?.closest?.("[data-vibink]"));
  }

  function pierceFromRoot(root, clientX, clientY, depth) {
    if (!root || depth > 8) return null;
    let hits;
    try {
      hits = root.elementsFromPoint(clientX, clientY);
    } catch {
      return null;
    }
    const candidate = (hits || []).find((element) => element instanceof Element && !isVibinkOverlayNode(element));
    if (!candidate) return null;
    if (candidate.shadowRoot) {
      const nested = pierceFromRoot(candidate.shadowRoot, clientX, clientY, depth + 1);
      if (nested && nested !== candidate) return nested;
    }
    if (candidate.tagName === "IFRAME" || candidate.tagName === "FRAME") {
      try {
        const doc = candidate.contentDocument;
        if (!doc) return candidate;
        const rect = candidate.getBoundingClientRect();
        const nested = pierceFromRoot(doc, clientX - rect.left, clientY - rect.top, depth + 1);
        return nested || candidate;
      } catch {
        return candidate;
      }
    }
    return candidate;
  }

  function deepestElementFromPoint(clientX, clientY) {
    const previous = canvas.style.pointerEvents;
    canvas.style.pointerEvents = "none";
    try {
      return pierceFromRoot(document, clientX, clientY, 0);
    } finally {
      canvas.style.pointerEvents = previous;
    }
  }

  function describeParentPath(element) {
    const path = [];
    let current = parentOf(element);
    while (current && path.length < MAX_PARENT_PATH && current !== document.documentElement) {
      const tag = String(current.tagName || "").toLowerCase();
      if (["html", "body", "head", "script", "style", "link", "meta"].includes(tag)) {
        current = parentOf(current);
        continue;
      }
      path.push({
        tag,
        id: safeToken(current.id),
        classes: Array.from(current.classList || []).map(classHint).filter(Boolean).slice(0, 3),
      });
      current = parentOf(current);
    }
    return path;
  }

  function elementSelector(element, tag, identifier, classHints) {
    if (identifier) return `${tag}#${identifier}`;
    const testId = classHint(element.getAttribute("data-testid") || element.getAttribute("data-test-id") || "");
    if (testId) return `${tag}[${element.hasAttribute("data-testid") ? "data-testid" : "data-test-id"}="${testId}"]`;
    const stable = (classHints || []).find((name) => /^[A-Za-z_-][A-Za-z0-9_-]*$/.test(name));
    let selector = stable ? `${tag}.${stable}` : tag;
    const parent = element.parentElement;
    if (!parent) return selector;
    const sameTag = [...parent.children].filter((child) => child.tagName === element.tagName);
    if (sameTag.length > 1) {
      const index = sameTag.indexOf(element) + 1;
      if (index > 0) selector += `:nth-of-type(${index})`;
    }
    return selector;
  }

  function safeRoute() {
    const route = String(location.pathname || "/")
      .split("/")
      .map((encodedSegment) => {
        let decodedSegment = encodedSegment;
        try {
          decodedSegment = decodeURIComponent(encodedSegment);
        } catch {
          // Preserve malformed URL text so the redactor can still bound it.
        }
        const segment = redact(decodedSegment, 80);
        return /\d{7,}/.test(segment) || /^[0-9a-f]{16,}$/i.test(segment)
          ? "[opaque-id]"
          : segment;
      })
      .join("/");
    return redact(route, 300);
  }

  function navigationFingerprint() {
    const value = `${location.pathname}\n${location.search}\n${location.hash}`;
    let hash = 2166136261;
    for (let index = 0; index < value.length; index += 1) {
      hash ^= value.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return `${value.length}:${hash >>> 0}`;
  }

  function id(prefix) {
    return prefix + "-" + randomUuid();
  }

  function normalizedPoint(event) {
    return {
      x: clamp(event.clientX / Math.max(1, window.innerWidth)),
      y: clamp(event.clientY / Math.max(1, window.innerHeight)),
    };
  }

  function downsample(points) {
    if (points.length <= MAX_POINTS) return points;
    const stride = Math.ceil(points.length / MAX_POINTS);
    const sampled = points.filter((_, index) => index % stride === 0);
    const last = points[points.length - 1];
    if (sampled[sampled.length - 1] !== last) sampled.push(last);
    return sampled.slice(0, MAX_POINTS);
  }

  function pixelDistance(a, b) {
    if (!a || !b) return Number.POSITIVE_INFINITY;
    return Math.hypot((a.x - b.x) * window.innerWidth, (a.y - b.y) * window.innerHeight);
  }

  function appendStrokePoints(existing, incoming) {
    const next = existing || [];
    for (const point of incoming) {
      const previous = next[next.length - 1];
      if (!previous || pixelDistance(previous, point) >= MIN_POINT_DISTANCE_PX) next.push(point);
    }
    // Preserve high-rate pen samples locally. Only the bridge needs the 400-point limit.
    return next.length > 4096 ? next.filter((_, i) => i % 2 === 0 || i === next.length - 1) : next;
  }

  function straightStroke(draft, point) {
    // Measure in CSS pixels so a wide viewport doesn't bias the direction.
    const start = draft.points[0];
    const dx = Math.abs(point.x - start.x) * innerWidth;
    const dy = Math.abs(point.y - start.y) * innerHeight;
    let end = point;
    if (dy <= dx / 4) end = { x: point.x, y: start.y };
    else if (dx <= dy / 4) end = { x: start.x, y: point.y };
    draft.straight = true;
    draft.points = [start, end];
  }

  function smoothStrokePoints(points) {
    if (!Array.isArray(points) || points.length < 3) return points;
    return points.map((point, index) => {
      if (index === 0 || index === points.length - 1) return point;
      const previous = points[index - 1];
      const next = points[index + 1];
      return {
        x: (previous.x + point.x * 2 + next.x) / 4,
        y: (previous.y + point.y * 2 + next.y) / 4,
      };
    });
  }

  function describeElement(element) {
    if (!(element instanceof Element)) return null;
    const rect = element.getBoundingClientRect();
    const computed = getComputedStyle(element);
    const classHints = Array.from(element.classList || []).map(classHint).filter(Boolean);
    const testId = classHint(element.getAttribute("data-testid") || element.getAttribute("data-test-id") || "");
    const nameHint = classHint(element.getAttribute("name") || "");
    if (testId && !classHints.includes(testId)) classHints.unshift(testId);
    if (nameHint && !classHints.includes(nameHint)) classHints.push(nameHint);
    const boundedHints = classHints.slice(0, MAX_CLASS_HINTS);
    const classes = boundedHints.filter((value) => /^[A-Za-z_-][A-Za-z0-9_-]*$/.test(value)).slice(0, 4);
    const identifier = safeToken(element.id);
    const tagName = element.tagName.toLowerCase();
    const ariaLabel = redact(element.getAttribute("aria-label") || "", 100);
    const labelledBy = labelledByText(element);
    const styles = Object.fromEntries(
      TARGET_STYLE_KEYS.map(([key, maxLength]) => [key, redact(computed[key], maxLength)]),
    );
    return {
      tagName,
      tag: tagName,
      id: identifier,
      classes,
      classHints: boundedHints,
      testId,
      name: nameHint,
      selector: elementSelector(element, tagName, identifier, boundedHints),
      parentPath: describeParentPath(element),
      role: safeToken(element.getAttribute("role")),
      ariaLabel,
      labelledBy,
      rect: {
        x: clamp(rect.left / Math.max(1, window.innerWidth)),
        y: clamp(rect.top / Math.max(1, window.innerHeight)),
        width: clamp(rect.width / Math.max(1, window.innerWidth)),
        height: clamp(rect.height / Math.max(1, window.innerHeight)),
      },
      styles,
    };
  }

  const host = document.createElement("div");
  host.id = "vibink-" + randomUuid();
  host.setAttribute("data-vibink", "overlay");
  host.style.display = "none";
  host.style.setProperty("--vb-selection-color", SELECTION_COLOR);
  document.documentElement.append(host);
  const shadow = host.attachShadow({ mode: "closed" });

  const style = document.createElement("style");
  style.textContent = [
    ":host{all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#fafafa}",
    "*{box-sizing:border-box}",
    ".vb-assistant-overlays{position:fixed;inset:0;z-index:0;overflow:hidden;pointer-events:none}",
    ".vb-assistant-overlay{position:absolute;pointer-events:none}",
    ".vb-assistant-overlay img{display:block;width:100%;height:100%;pointer-events:none;user-select:none}",
    ".vb-assistant-overlay-label{position:absolute;left:4px;bottom:4px;max-width:calc(100% - 8px);padding:3px 5px;border-radius:5px;background:rgba(17,17,19,.88);color:#fafafa;font:600 10px/1.25 Inter,system-ui,sans-serif;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;pointer-events:none}",
    ".vb-canvas{position:fixed;inset:0;z-index:1;width:100vw;height:100vh;pointer-events:none;touch-action:pinch-zoom}",
    ".vb-select-hover{position:fixed;inset:0;z-index:2;width:100vw;height:100vh;pointer-events:none}.vb-select-hover[hidden]{display:none}",
    ".vb-resize-handles{position:fixed;inset:0;z-index:3;pointer-events:none}.vb-resize-handles[hidden],.vb-resize-handle[hidden]{display:none}.vb-resize-handle{position:absolute;display:grid;place-items:center;width:24px;height:24px;padding:0;border:0;background:transparent;pointer-events:auto;touch-action:none;cursor:pointer;transform:translate(-50%,-50%)}.vb-resize-handle::after{content:'';width:8px;height:8px;border:2px solid var(--vb-selection-color);border-radius:2px;background:transparent;box-sizing:border-box}.vb-resize-handle:hover::after,.vb-resize-handle:focus-visible::after{outline:1px solid var(--vb-selection-color);outline-offset:2px}.vb-resize-handle:focus-visible{outline:2px solid var(--vb-selection-color);outline-offset:-2px}.vb-resize-handle:active::after{outline:2px solid var(--vb-selection-color)}@media(pointer:coarse){.vb-resize-handle{width:44px;height:44px}.vb-resize-handle::after{width:12px;height:12px}}",
    ".vb-proposal-layer{position:fixed;inset:0;z-index:2;pointer-events:none}",
    ".vb-proposal{position:absolute;min-width:88px;min-height:72px;border:2px dashed var(--proposal-color,#a78bfa);border-radius:12px;background:rgba(109,40,217,.14);box-shadow:0 0 0 1px rgba(10,10,12,.7),0 0 28px rgba(167,139,250,.28);pointer-events:auto;touch-action:none;animation:vb-proposal-pulse 1.8s ease-in-out infinite}",
    ".vb-proposal[hidden]{display:none}",
    ".vb-proposal-head{display:flex;align-items:center;gap:6px;min-height:38px;padding:5px 7px;border-radius:9px 9px 0 0;background:rgba(17,17,19,.92);cursor:grab;touch-action:none}",
    ".vb-proposal-kicker{flex:0 0 auto;padding:2px 5px;border-radius:4px;background:var(--proposal-color,#a78bfa);color:#111113;font:900 9px/1.2 system-ui;letter-spacing:.08em}",
    ".vb-proposal-label{min-width:0;flex:1;height:28px;border:1px solid #52525b;border-radius:6px;padding:0 6px;background:#09090b;color:#fff;font:600 11px/1 system-ui}",
    ".vb-proposal-actions{position:absolute;left:6px;bottom:6px;display:flex;gap:5px;padding:4px;border-radius:9px;background:rgba(17,17,19,.92);pointer-events:auto}",
    ".vb-proposal-action{display:inline-flex;align-items:center;gap:4px;min-height:34px;padding:0 8px;border:1px solid #52525b;border-radius:7px;background:#27272a;color:#fff;font:700 10px/1 system-ui;cursor:pointer;touch-action:manipulation}",
    ".vb-proposal-action[data-decision='approved']{border-color:#34d399;background:#064e3b}",
    ".vb-proposal-action[data-decision='rejected']{border-color:#fb7185;background:#4c0519}",
    ".vb-proposal-resize{position:absolute;right:-7px;bottom:-7px;display:grid;place-items:center;width:34px;height:34px;border:2px solid #111113;border-radius:9px;background:var(--proposal-color,#a78bfa);color:#111113;cursor:pointer;pointer-events:auto;touch-action:none}",
    "@keyframes vb-proposal-pulse{0%,100%{filter:saturate(.9);opacity:.82}50%{filter:saturate(1.25);opacity:1}}",
    ".vb-toolbar{--vb-corner:12px;--vb-header-size:48px;position:fixed;top:14px;right:14px;z-index:4;width:146px;max-height:calc(100vh - 28px);display:flex;flex-direction:column;pointer-events:auto;border:1px solid #47394f;border-radius:var(--vb-corner);background:radial-gradient(ellipse at top right,#322042,transparent 65%),#0d0a13;box-shadow:0 18px 48px rgba(0,0,0,.34);overflow:auto;overscroll-behavior:contain;user-select:none}",
    ".vb-toolbar[data-temporary-select='true']{border-color:#38bdf8;box-shadow:0 0 0 2px rgba(56,189,248,.24),0 18px 48px rgba(0,0,0,.34)}",
    ".vb-toolbar-head{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0;padding:0;border-bottom:1px solid #34343a}",
    ".vb-grip{position:relative;display:flex;align-items:center;justify-content:center;gap:3px;min-width:0;height:44px;border-radius:7px;background:#222228;cursor:grab;touch-action:none}",
    ".vb-grip:active{cursor:grabbing}",
    ".vb-logo{display:block;width:22px;height:22px;border-radius:6px}",
    ".vb-dot{position:absolute;right:calc(50% - 16px);top:calc(50% - 16px);width:6px;height:6px;border-radius:99px;background:#52525b;box-shadow:0 0 0 2px rgba(82,82,91,.2)}",
    ".vb-dot[data-connected='true']{background:#34d399;box-shadow:0 0 0 2px rgba(52,211,153,.16)}",
    ".vb-input-mode{position:absolute;width:1px;height:1px;clip-path:inset(50%);overflow:hidden;white-space:nowrap}",
    ".vb-pen-cursor{position:fixed;left:0;top:0;z-index:3;width:var(--tip-size);height:var(--tip-size);border-radius:50%;box-shadow:0 0 0 1px #ffffffde,0 0 0 2px #11182780;pointer-events:none;opacity:0}",
    ".vb-pen-cursor[data-open='true']{opacity:1}",
    ".vb-tool-grid,.vb-action-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0;padding:0}",
    ".vb-tool-grid>.vb-tool:last-child:nth-child(odd),.vb-action-grid:not(.vb-walkthrough-controls)>.vb-action:last-child:nth-child(odd){grid-column:1/-1}",
    ".vb-action-grid{border-top:1px solid #34343a}",
    ".vb-tool,.vb-action{position:relative;display:flex;min-width:0;min-height:48px;flex-direction:column;align-items:center;justify-content:center;padding:4px;border:0;border-radius:0;background:transparent;color:#c5bdcf;cursor:pointer;touch-action:manipulation}",
    ".vb-tool:hover:not(:disabled),.vb-action:hover:not(:disabled){background:#392a49;color:#fff}",
    ".vb-key{position:absolute;left:5px;top:4px;font:500 10px/1 system-ui;color:inherit;opacity:.8;pointer-events:none}",
    ".vb-video{position:relative;display:grid;min-height:var(--vb-header-size);border-bottom-left-radius:calc(var(--vb-corner) - 1px)}.vb-video [hidden],.vb-camera-preview[hidden]{display:none}",
    ".vb-video button{display:flex;align-items:center;justify-content:center;gap:4px;cursor:pointer;color:#e4daef;background:transparent;border:0;padding:0;touch-action:manipulation;font:600 11px system-ui}.vb-video button:hover,.vb-video button[aria-expanded=true]{background:#392a49}.vb-video button:focus-visible{outline:2px solid #c4b5fd;outline-offset:-2px}",
    ".vb-toolbar .vb-video [data-video=start]{border-radius:inherit;gap:2px}.vb-record-icon{position:relative;display:flex;color:#fb7185}.vb-video [data-ready=true] .vb-record-icon{color:#6ee7b7}.vb-video [data-holding=true] .vb-record-icon:after{content:'';position:absolute;inset:-1px;border:2px solid white;border-radius:50%;animation:vb-record-hold .5s linear forwards}@keyframes vb-record-hold{from{clip-path:inset(100% 0 0)}to{clip-path:inset(0)}}.vb-walkthrough-controls>[data-action=css]{grid-column:1/-1}",
    ".vb-video [data-video=settings]{position:absolute;right:0;top:0;width:23px;height:26px;border-radius:5px;font:600 10px/1 system-ui;font-variant-numeric:tabular-nums;color:#ded4ec}.vb-video[data-phase=Closed] [data-video=settings][data-enabled=true]{color:#6ee7b7}.vb-video [data-video=settings]:after{content:'';border:4px solid transparent;border-bottom-color:currentColor;border-top:0}",
    ".vb-video:has(.vb-transport:not([hidden])){background:#2b1425}.vb-video .vb-transport:not([hidden])+button{width:100%;height:39%;top:auto;bottom:0;color:#fda4af}.vb-video[data-phase=Paused] .vb-transport+button{color:#fcd34d}",
    ".vb-transport{display:grid;position:absolute;inset:0 0 39%;grid-template-columns:1fr 1fr}.vb-transport [data-video=pause] i{box-sizing:content-box;width:4px;height:13px;border-inline:4px solid currentColor}.vb-video[data-phase=Paused] [data-video=pause] i{border:7px solid transparent;border-left:11px solid currentColor;border-right:0;width:0;height:0}.vb-transport [data-video=stop] i{width:13px;height:13px;border-radius:3px;background:#fb7185}",
    ".vb-devices{display:grid;position:fixed;z-index:7;width:162px;max-height:calc(100vh - 16px);overflow:auto;border:1px solid #58456a;border-radius:12px;padding:4px;background:#21192a;box-shadow:0 8px 22px #0004}.vb-devices button{min-height:40px;justify-content:space-between;padding:0 9px;border-radius:8px;font-size:12px}.vb-devices [data-video]:after{content:attr(data-value);color:#b4a7c5}.vb-devices button[aria-pressed=true]:after{color:#6ee7b7}",
    ".vb-camera-preview{position:fixed;z-index:3;aspect-ratio:1;object-fit:cover;border-radius:50%;box-shadow:0 0 0 2px #fff,0 4px 20px #0005;pointer-events:auto;touch-action:none;user-select:none;cursor:grab}.vb-camera-preview:active{cursor:grabbing}.vb-camera-preview:not([src]){display:none}",
    ".vb-tool[data-stylus='true']::after{content:'';position:absolute;right:7px;top:7px;width:5px;height:5px;border-radius:50%;background:#67e8f9}",
    ".vb-tool[data-tool='select'][data-stylus='true']::after{right:auto;left:6px;top:18px}",
    ".vb-tool[aria-pressed='true'],.vb-action[aria-pressed='true']{background:#7135c8;color:#fff}",
    ".vb-icon{display:block;width:16px;height:16px;flex:0 0 16px}",
    ".vb-toolbar .vb-icon{width:24px;height:24px;flex:0 0 24px}",
    ".vb-toolbar .vb-tool,.vb-toolbar .vb-action,.vb-toolbar .vb-grip{border-radius:0;padding:4px}",
    ".vb-toolbar-head>.vb-action,.vb-toolbar-head>.vb-grip{height:var(--vb-header-size);min-height:var(--vb-header-size)}",
    ".vb-toolbar-head .vb-logo{width:36px;height:36px;flex:0 0 36px}.vb-grip .vb-eraser-slot,.vb-grip .vb-eraser-ring{width:36px;height:36px;flex-basis:36px}.vb-grip .vb-dot{right:calc(50% - 22px);top:calc(50% - 22px)}",
    ".vb-toolbar .vb-grip{border-top-left-radius:calc(var(--vb-corner) - 1px)}",
    ".vb-toolbar [data-action='close']{border-top-right-radius:calc(var(--vb-corner) - 1px)}",
    ".vb-toolbar:has(>.vb-panel-note:empty)>.vb-walkthrough-controls>.vb-video{border-bottom-left-radius:calc(var(--vb-corner) - 1px)}.vb-toolbar:has(>.vb-panel-note:empty)>.vb-walkthrough-controls>.vb-action:last-child{border-bottom-right-radius:calc(var(--vb-corner) - 1px)}",
    ".vb-action[data-action='record-area'][aria-pressed='true']{background:#881337;border-color:#fb7185;color:#fff1f2}",
    ".vb-action[data-action='record-area'][data-ready='true']{color:#6ee7b7}",
    ".vb-toolbar .vb-tool:focus-visible,.vb-toolbar .vb-action:focus-visible{outline:none;background:#a88ac8;color:#17111f}",
    ".vb-toolbar-head,.vb-tool-grid,.vb-action-grid{flex-shrink:0}",
    ".vb-action:disabled{opacity:.4;cursor:default}",
    ".vb-color-swatch{width:24px;height:24px;flex:none;border:1px solid #a1a1aa;border-radius:5px;background:#a78bfa}",
    ".vb-palette{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}",
    ".vb-palette button{min-height:44px;border:2px solid #71717a;border-radius:8px;cursor:pointer}",
    ".vb-color-hex{width:100%;min-height:44px;padding:8px;border:1px solid #71717a;border-radius:8px;background:#18181b;color:#fff;font:14px system-ui}",
    ".vb-ruler-labels{position:fixed;inset:0;z-index:2;pointer-events:none}",
    ".vb-ruler-label{position:absolute;min-height:28px;padding:0;border:2px solid transparent;background:transparent;cursor:pointer;pointer-events:auto;border-radius:3px}",
    ".vb-ruler-label[aria-pressed='true']{border-color:#fff}",
    ".vb-ruler-label:focus-visible{outline:3px solid #38bdf8;outline-offset:2px}",
    ".vb-control-label{display:block;max-width:100%;margin-top:3px;overflow:hidden;color:inherit;font:500 10px/1.1 system-ui;text-align:center;text-overflow:ellipsis;white-space:nowrap}",
    ".vb-action[data-unread='true']::after{content:'';position:absolute;top:calc(50% - 18px);right:calc(50% - 18px);width:6px;height:6px;border:2px solid #18181b;border-radius:99px;background:#38bdf8;pointer-events:none}",
    ".vb-color-control{grid-column:1/-1;display:flex;min-height:32px;align-items:center;justify-content:center;gap:6px;border:1px solid transparent;border-radius:7px;color:#d4d4d8;font:700 8px/1 system-ui;cursor:pointer}",
    ".vb-color-control:hover{background:#2a2a30;color:#fff}",
    ".vb-color{width:20px;height:20px;border:0;padding:1px;border-radius:5px;background:#27272a;cursor:pointer;touch-action:manipulation}",
    ".vb-eraser-slot{position:relative;display:block;width:24px;height:24px;flex:0 0 24px}.vb-eraser-ring{position:absolute;inset:0;width:24px;height:24px;opacity:0;pointer-events:none}.vb-eraser-slot>.vb-icon,.vb-eraser-ring{transition:opacity .1s ease-out}.vb-eraser-slot[data-holding='true']>.vb-icon{opacity:0}.vb-eraser-slot[data-holding='true']>.vb-eraser-ring{opacity:1}",
    "@media(prefers-reduced-motion:reduce){.vb-eraser-slot>.vb-icon,.vb-eraser-ring{transition:none}}",
    ".vb-eraser-label{display:grid;overflow:hidden}.vb-eraser-label>span{grid-area:1/1;transition:opacity .12s ease-out,transform .12s ease-out}.vb-eraser-label>[data-label='clear']{opacity:0;transform:translateY(6px)}.vb-eraser-label[data-holding='true']>[data-label='normal']{opacity:0;transform:translateY(-6px)}.vb-eraser-label[data-holding='true']>[data-label='clear']{opacity:1;transform:translateY(0)}",
    "@media(prefers-reduced-motion:reduce){.vb-eraser-label>span{transition:none;transform:none!important}}",
    ".vb-area-actions{position:fixed;z-index:6;display:grid;grid-template-columns:repeat(5,minmax(0,1fr));width:min(290px,calc(100vw - 16px));border:1px solid #665874;border-radius:10px;background:#1c1427;pointer-events:auto;box-shadow:0 4px 16px #0005}",
    ".vb-area-actions[hidden]{display:none}.vb-area-actions>.vb-action:first-child{border-radius:9px 0 0 9px}.vb-area-actions>.vb-action:last-child{border-radius:0 9px 9px 0}.vb-area-actions .vb-icon{width:24px;height:24px;flex-basis:24px}",
    ".vb-area-actions .vb-action{transition:background-color .14s}.vb-area-actions .vb-action:focus-visible{outline:none;background:#a88ac8;color:#17111f}.vb-area-actions .vb-action:active:not(:disabled) .vb-icon{transform:translateY(2px)}",
    "@media(prefers-reduced-motion:reduce){.vb-area-actions .vb-action{transition:none}.vb-area-actions .vb-action:active:not(:disabled) .vb-icon{transform:none}}",
    ":host([data-vibink-snapshot]) *{visibility:hidden!important}",
    ":host([data-vibink-snapshot]) .vb-canvas{visibility:visible!important}",
    ".vb-panel{position:fixed;z-index:5;width:min(310px,calc(100vw - 20px));max-height:calc(100vh - 20px);overflow:auto;pointer-events:auto;border:1px solid rgba(255,255,255,.16);border-radius:14px;background:radial-gradient(ellipse at top right,#322042,transparent 65%),#0d0a13;box-shadow:0 18px 48px rgba(0,0,0,.38);color:#fafafa}",
    ".vb-panel[hidden]{display:none}",
    ":host([data-local]) .vb-viewport-controls,:host([data-local]) [data-action='diagnostics'],:host([data-local]) [data-action='suggest'],:host([data-local]) [data-action='css'],:host([data-local]) [data-area-action='snapshot'],:host([data-local]) .vb-dot{display:none!important}",
    ":host([data-local]) .vb-area-actions{grid-template-columns:repeat(4,minmax(0,1fr));width:min(240px,calc(100vw - 16px))}",
    ".vb-panel-head{display:flex;align-items:center;gap:8px;min-height:48px;padding:0;border-bottom:1px solid #47394f;cursor:grab;touch-action:none}",
    ".vb-panel-title{min-width:0;flex:1;padding:12px 16px;font:650 14px/1.2 system-ui}",
    ".vb-panel-close{display:grid;place-items:center;flex:0 0 48px;width:48px;height:48px;padding:12px;border:0;border-radius:0 13px 0 0;background:transparent;color:#c5bdcf;cursor:pointer}",
    ".vb-panel-body{display:grid;gap:12px;padding:16px}",
    ".vb-panel-copy{margin:0;color:#d4d4d8;font:400 13px/1.45 system-ui;white-space:pre-wrap}",
    ".vb-panel-status{padding:0;color:#f7f4ff;font:500 13px/1.4 system-ui}",
    ".vb-panel-note{margin:0;color:#a1a1aa;font:500 10px/1.4 system-ui}",
    ".vb-css-badge{padding:4px 7px;border-radius:6px;background:#312e81;color:#c4b5fd;font:900 9px/1.2 system-ui;letter-spacing:.08em}",
    ".vb-css-field{display:grid;grid-template-columns:82px 1fr 62px;align-items:center;gap:7px;color:#e4e4e7;font:700 10px/1.2 system-ui}",
    ".vb-css-field input[type='range']{width:100%;accent-color:#a78bfa}",
    ".vb-css-field input[type='number'],.vb-css-field select{width:100%;height:34px;border:1px solid #52525b;border-radius:7px;padding:0 6px;background:#09090b;color:#fff;font:600 12px/1 system-ui}",
    ".vb-css-actions{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}",
    ".vb-css-actions button{min-height:42px;border:1px solid #52525b;border-radius:8px;background:#27272a;color:#fff;font:700 10px/1.2 system-ui;cursor:pointer;touch-action:manipulation}",
    ".vb-css-actions [data-css-action='submit']{border-color:#a78bfa;background:#5b21b6}",
    ".vb-toast{position:fixed;left:50%;bottom:22px;transform:translate(-50%,12px);max-width:min(520px,calc(100vw - 28px));padding:8px 11px;border:1px solid rgba(255,255,255,.14);border-radius:9px;background:#18181b;color:#fafafa;box-shadow:0 12px 35px rgba(0,0,0,.35);font-size:11px;opacity:0;transition:opacity .16s,transform .16s;pointer-events:none}",
    ".vb-toast[data-open='true']{opacity:1;transform:translate(-50%,0)}",
    ".vb-text-editor{position:fixed;z-index:2;min-width:180px;height:34px;padding:0 9px;border:2px solid #8b5cf6;border-radius:8px;background:#111113;color:#fff;font:600 13px system-ui;box-shadow:0 8px 28px rgba(0,0,0,.4);pointer-events:auto}",
    ".vb-text-editor[hidden]{display:none}",
    "@media(max-width:420px){.vb-toolbar{top:8px;right:8px;width:146px;max-height:calc(100vh - 16px)}.vb-panel{width:min(270px,calc(100vw - 16px))}.vb-css-field{grid-template-columns:72px 1fr 58px}}",
    "@media(hover:none) and (pointer:coarse){.vb-toolbar{--vb-corner:16px;--vb-header-size:56px;top:8px;right:8px;width:170px;max-height:calc(100vh - 16px)}.vb-toolbar-head{grid-template-columns:repeat(2,minmax(0,1fr));gap:0;padding:0}.vb-grip{height:54px}.vb-logo{width:38px;height:38px}.vb-tool-grid,.vb-action-grid{gap:0;padding:0}.vb-tool,.vb-action{min-height:56px;border-radius:0}.vb-icon{width:24px;height:24px;flex-basis:24px}.vb-control-label{font-size:11px}.vb-color-control{min-height:54px;font-size:11px}.vb-color{width:38px;height:38px}.vb-panel{width:min(360px,calc(100vw - 16px))}.vb-panel-head{min-height:58px}.vb-panel-close{width:46px;height:46px}.vb-panel-title{font-size:14px}.vb-panel-copy,.vb-panel-status{font-size:13px}.vb-css-field{grid-template-columns:96px 1fr 72px;font-size:12px}.vb-css-field input[type='number'],.vb-css-field select{height:46px;font-size:15px}.vb-css-actions button{min-height:50px;font-size:12px}.vb-proposal-action{min-height:46px;font-size:12px}.vb-proposal-resize{width:46px;height:46px}.vb-toast{padding:12px 14px;border-radius:12px;font-size:14px}.vb-text-editor{min-width:230px;height:48px;font-size:16px}}",
    ".vb-toolbar .vb-grip{background:transparent}.vb-toolbar .vb-grip:hover{background:#392a49}.vb-dropdown-caret{position:absolute;right:7px;top:7px;width:0;height:0;border-left:3px solid transparent;border-right:3px solid transparent;border-top:4px solid currentColor;opacity:.7}.vb-stylus-setting{display:flex;align-items:center;justify-content:space-between;gap:16px;width:100%;min-height:48px;padding:12px 16px;border:0;border-radius:0;background:transparent;color:inherit;font:500 13px system-ui;cursor:pointer}.vb-stylus-setting:hover,.vb-stylus-setting:focus-visible{outline:none;background:#392a49}.vb-stylus-setting:active{background:#49355d}.vb-setting-switch{width:32px;height:20px;padding:2px;border-radius:12px;background:#65586e}.vb-setting-switch::before{content:'';display:block;width:16px;height:16px;border-radius:50%;background:white;transition:transform .14s}.vb-stylus-setting[aria-pressed='true'] .vb-setting-switch{background:#7133c6}.vb-stylus-setting[aria-pressed='true'] .vb-setting-switch::before{transform:translateX(12px)}.vb-walkthrough-controls>[data-action='css']{border-bottom-left-radius:calc(var(--vb-corner) - 1px)}",
    ".vb-grip[data-unread='true']::after{right:calc(50% + 9px)}.vb-panel input:focus-visible,.vb-panel select:focus-visible{outline:none;border-color:#b89ed5;background-color:#30213f}.vb-css-actions button:active:not(:disabled){transform:translateY(1px)}@media(prefers-reduced-motion:reduce){.vb-css-actions button:active:not(:disabled){transform:none}}",
    ".vb-eraser-slot[data-holding='true']>.vb-logo{opacity:0}.vb-eraser-slot>.vb-logo{transition:opacity .1s}.vb-css-field select{grid-column:2/-1}@media(pointer:coarse){.vb-css-field input[type='number'],.vb-css-field select{height:44px}}",
    ".vb-toolbar .vb-grip:focus-visible{outline:none;background:#a88ac8}.vb-toolbar .vb-grip[data-dragging='true']{cursor:grabbing}.vb-walkthrough-controls>.vb-action:only-child{grid-column:1/-1;border-radius:0 0 calc(var(--vb-corner) - 1px) calc(var(--vb-corner) - 1px)!important}",
    ".vb-panel{scrollbar-width:thin;scrollbar-color:#796b88 transparent}.vb-panel::-webkit-scrollbar{width:6px;height:6px}.vb-panel::-webkit-scrollbar-thumb{background:#796b88;border-radius:8px}.vb-panel::-webkit-scrollbar-button{display:none;width:0;height:0}.vb-panel-body{gap:0;padding:0}.vb-panel-body>.vb-panel-copy,.vb-panel-body>.vb-panel-status,.vb-panel-body>.vb-panel-note,.vb-panel-body>.vb-shortcut,.vb-panel-body>label,.vb-panel-body>.vb-palette{padding:12px 16px}.vb-panel-title{font-size:14px}.vb-panel-note{font:400 12px/1.4 system-ui}.vb-panel-status:empty{display:none}.vb-css-field{grid-template-columns:64px minmax(0,1fr) 64px;font:500 13px/1.3 system-ui}.vb-css-field input[type='number'],.vb-css-field select{height:40px;font-size:13px;border-color:#65586e;background:#17111f}.vb-css-actions{gap:0;grid-template-columns:repeat(3,minmax(0,1fr));padding:0!important;border-top:1px solid #47394f}.vb-css-actions button{min-height:48px;padding:12px 8px;border:0;border-radius:0;background:transparent;font:600 12px/1.3 system-ui}.vb-css-actions button:hover{background:#392a49}.vb-css-actions button:active{background:#49355d}.vb-css-actions button:focus-visible{outline:none;background:#a88ac8;color:#17111f}.vb-css-actions [data-css-action='submit']{background:#7133c6}.vb-panel-body.vb-css-actions{padding:0}.vb-palette{gap:0;grid-template-columns:repeat(4,minmax(0,1fr));padding:0!important}.vb-palette button{min-height:48px;border:0;border-radius:0}.vb-color-hex{margin-top:8px}.vb-shortcut{display:flex;align-items:center;gap:10px;font:400 13px/1.4 system-ui;cursor:pointer}.vb-shortcut:hover{background:#392a49}.vb-shortcut input{accent-color:#a78bfa;width:18px;height:18px;margin:0}.vb-panel[data-view='suggest'] [data-info-only],.vb-panel[data-view='suggest'] .vb-shortcut{display:none}.vb-feedback-panel .vb-panel-status{font-weight:400}.vb-feedback-panel [data-completion-prompt]{padding:0}.vb-feedback-panel [data-completion-message]{padding:12px 16px}.vb-feedback-panel [data-completion-prompt] .vb-css-actions{grid-template-columns:repeat(2,minmax(0,1fr))}",
    "@media(pointer:coarse){.vb-css-field input[type=number],.vb-css-field select{height:44px}}",
    ".vb-tool,.vb-action,.vb-panel-close,.vb-css-actions button{transition:background-color 140ms ease,color 140ms ease;box-shadow:none}",
    ".vb-toolbar .vb-icon,.vb-color-swatch,.vb-panel-close .vb-icon{transition:transform 90ms ease}",
    ".vb-tool-icon{position:relative;display:block;width:24px;height:24px;flex:0 0 24px;transition:transform 90ms ease}.vb-tool-color{position:absolute;right:-2px;bottom:-1px;width:7px;height:7px;border:1px solid #21162e;border-radius:50%;box-shadow:0 0 0 1px #ffffff55;pointer-events:none}.vb-toolbar button:active>.vb-tool-icon{transform:translateY(2px)}@media(prefers-reduced-motion:reduce){.vb-tool-icon{transition:none}.vb-toolbar button:active>.vb-tool-icon{transform:none}}",
    ".vb-toolbar button:not(:disabled):active>.vb-icon,.vb-toolbar button:not(:disabled):active>.vb-color-swatch,.vb-panel-close:active>.vb-icon{transform:translateY(2px)}",
    ".vb-panel-close:hover{background:#392a49;color:#fff}.vb-panel-close .vb-icon{width:24px;height:24px}",
    ".vb-panel button:focus-visible,.vb-panel input:focus-visible{outline:none;background:#a88ac8;color:#17111f}",
    ".vb-color-panel .vb-panel-head{gap:0;padding:0}.vb-color-bucket{display:flex;align-items:center;justify-content:center;width:48px;flex:0 0 48px}.vb-color-bucket .vb-icon{width:24px;height:24px;filter:drop-shadow(0 0 1px #ffffff80)}.vb-color-panel .vb-color-hex{flex:1;min-width:0;width:0;min-height:48px;margin:0;padding:12px 4px;border:0;border-radius:0;background:transparent;font:600 14px/1.4 system-ui;color:#f7f4ff}.vb-color-panel .vb-color-hex:focus-visible{background:#30213f;color:#f7f4ff}.vb-color-panel .vb-palette{grid-template-columns:repeat(6,minmax(0,1fr))}.vb-color-panel .vb-palette button{position:relative;display:flex;align-items:center;justify-content:center;padding:12px;transition:filter 140ms ease}.vb-color-panel .vb-palette button::after{content:'';position:absolute;inset:0;background:#fff;opacity:0;pointer-events:none;transition:opacity 140ms ease}.vb-color-panel .vb-palette button:hover::after{opacity:.16}.vb-color-panel .vb-palette button:focus-visible::after{opacity:.26}.vb-color-panel .vb-palette .vb-icon{position:relative;z-index:1;width:24px;height:24px;opacity:0;transform:scale(.85);transition:opacity 140ms ease,transform 140ms ease}.vb-color-panel .vb-palette button:hover .vb-icon,.vb-color-panel .vb-palette button:focus-visible .vb-icon{opacity:.45;transform:scale(1)}.vb-color-panel .vb-palette button[aria-pressed='true'] .vb-icon{opacity:1;transform:scale(1)}.vb-color-panel .vb-palette button:active .vb-icon{transform:translateY(2px)}@media(prefers-reduced-motion:reduce){.vb-color-panel .vb-palette button,.vb-color-panel .vb-palette button::after,.vb-color-panel .vb-palette .vb-icon{transition:none}.vb-color-panel .vb-palette button:active .vb-icon{transform:none}}",
    ".vb-thickness{display:flex;align-items:center;min-height:56px;padding:4px 16px}.vb-thickness .vb-thickness-input{appearance:none;-webkit-appearance:none;width:100%;min-width:0;height:44px;margin:0;padding:0;border:0;border-radius:0;background:transparent;box-shadow:none;cursor:pointer}.vb-thickness .vb-thickness-input:focus-visible{outline:none;background:transparent;border:0}.vb-thickness-input::-webkit-slider-runnable-track{height:var(--stroke-size,3px);border:0;border-radius:99px;background:var(--stroke-color,#a78bfa)}.vb-thickness-input::-webkit-slider-thumb{appearance:none;-webkit-appearance:none;width:var(--knob-size,14px);height:var(--knob-size,14px);margin-top:calc((var(--stroke-size,3px) - var(--knob-size,14px))/2);border:0;border-radius:50%;background:var(--stroke-color,#a78bfa);box-shadow:none;transition:filter .14s}.vb-thickness-input::-moz-range-track{height:var(--stroke-size,3px);border:0;border-radius:99px;background:var(--stroke-color,#a78bfa)}.vb-thickness-input::-moz-range-thumb{width:var(--knob-size,14px);height:var(--knob-size,14px);border:0;border-radius:50%;background:var(--stroke-color,#a78bfa);box-shadow:none}.vb-thickness-input:hover::-webkit-slider-thumb,.vb-thickness-input:focus-visible::-webkit-slider-thumb{filter:brightness(1.2)}.vb-thickness-input:active::-webkit-slider-thumb{filter:brightness(.9)}.vb-thickness-input:focus-visible::-webkit-slider-runnable-track{filter:brightness(1.2)}.vb-thickness-input:focus-visible::-moz-range-track{filter:brightness(1.2)}@media(prefers-reduced-motion:reduce){.vb-thickness-input::-webkit-slider-thumb{transition:none}}",
    ".vb-shape-picker{display:grid;grid-template-columns:repeat(3,1fr);width:146px;overflow:hidden;padding:0;gap:0}.vb-shape-picker[hidden]{display:none}.vb-shape-picker>.vb-action{padding:12px;transition:background-color .14s}.vb-shape-picker>.vb-action:first-child{border-radius:13px 0 0 13px}.vb-shape-picker>.vb-action:last-child{border-radius:0 13px 13px 0}.vb-shape-picker .vb-icon{width:24px;height:24px;flex-basis:24px;transition:transform .14s}.vb-shape-picker>.vb-action:active .vb-icon{transform:translateY(2px)}@media(hover:none) and (pointer:coarse){.vb-shape-picker{width:170px}}@media(prefers-reduced-motion:reduce){.vb-shape-picker>.vb-action,.vb-shape-picker .vb-icon{transition:none}.vb-shape-picker>.vb-action:active .vb-icon{transform:none}}",
    ".vb-panel [hidden]{display:none!important}.vb-toolbar>.vb-panel-note:not(:empty){padding:10px 12px;color:#d9c6f4}",
    ".vb-toolbar,.vb-panel{scrollbar-width:auto;scrollbar-color:auto}.vb-toolbar::-webkit-scrollbar,.vb-panel::-webkit-scrollbar{width:6px;height:6px}.vb-toolbar::-webkit-scrollbar-thumb,.vb-panel::-webkit-scrollbar-thumb{background:#82728e;border-radius:6px}.vb-toolbar::-webkit-scrollbar-track,.vb-panel::-webkit-scrollbar-track{margin-block:12px}.vb-toolbar::-webkit-scrollbar-button,.vb-panel::-webkit-scrollbar-button{display:none;width:0;height:0}",
    "@media(prefers-reduced-motion:reduce){.vb-tool,.vb-action,.vb-panel-close,.vb-css-actions button,.vb-toolbar .vb-icon,.vb-color-swatch{transition:none}.vb-toolbar button:not(:disabled):active>.vb-icon,.vb-toolbar button:not(:disabled):active>.vb-color-swatch,.vb-panel-close:active>.vb-icon{transform:none}}",
  ].join("");
  shadow.append(style);

  const assistantOverlayLayer = document.createElement("div");
  assistantOverlayLayer.className = "vb-assistant-overlays";
  assistantOverlayLayer.setAttribute("aria-hidden", "true");
  shadow.append(assistantOverlayLayer);

  const proposalLayer = document.createElement("div");
  proposalLayer.className = "vb-proposal-layer";
  shadow.append(proposalLayer);

  const canvas = document.createElement("canvas");
  canvas.className = "vb-canvas";
  canvas.setAttribute("aria-hidden", "true");
  shadow.append(canvas);
  let context = canvas.getContext("2d");
  const liveInk = document.createElement("canvas");
  liveInk.className = "vb-live-ink";
  liveInk.style.cssText = "position:fixed;inset:0;z-index:1;width:100vw;height:100vh;pointer-events:none";
  shadow.append(liveInk);
  const liveContext = liveInk.getContext("2d");
  let liveDirty = false;
  function paintStroke() {
    if (liveInk.width !== canvas.width || liveInk.height !== canvas.height) {
      liveInk.width = canvas.width;
      liveInk.height = canvas.height;
      const ratio = Math.min(2, devicePixelRatio || 1);
      liveContext.setTransform(ratio, 0, 0, ratio, 0, 0);
    }
    const saved = context;
    context = liveContext;
    try {
      if (liveDirty) context.clearRect(...liveDirty);
      const { points, width } = state.draft;
      let left = 1, right = 0, top = 1, bottom = 0;
      for (const p of points) {
        left = Math.min(left, p.x); right = Math.max(right, p.x);
        top = Math.min(top, p.y); bottom = Math.max(bottom, p.y);
      }
      const pad = width + 2;
      liveDirty = [left * innerWidth - pad, top * innerHeight - pad,
        (right - left) * innerWidth + 2 * pad, (bottom - top) * innerHeight + 2 * pad];
      drawAnnotation(state.draft);
    } finally { context = saved; }
  }

  const outlineLayer = document.createElement("canvas");
  outlineLayer.className = "vb-selection-outline";
  outlineLayer.style.cssText = "position:fixed;inset:0;z-index:2;width:100vw;height:100vh;pointer-events:none";
  outlineLayer.setAttribute("aria-hidden", "true");
  shadow.append(outlineLayer);
  const outlineContext = outlineLayer.getContext("2d");
  const outlines = [];

  const selectionHover = document.createElement("canvas");
  selectionHover.className = "vb-select-hover";
  selectionHover.hidden = true;
  selectionHover.setAttribute("aria-hidden", "true");
  shadow.append(selectionHover);
  const resizeHandles = document.createElement("div");
  resizeHandles.className = "vb-resize-handles";
  resizeHandles.hidden = true;
  resizeHandles.setAttribute("role", "group");
  resizeHandles.setAttribute("aria-label", "Resize selected annotation");
  for (const [handle, label] of Object.entries({ nw: "top left", ne: "top right", sw: "bottom left", se: "bottom right", start: "start point", end: "end point" })) {
    const button = document.createElement("button");
    button.type = "button"; button.className = "vb-resize-handle"; button.dataset.resizeHandle = handle;
    button.setAttribute("aria-label", `Resize ${label}. Drag or use arrow keys; Shift for larger steps.`);
    button.title = `Resize ${label}`;
    resizeHandles.append(button);
  }
  shadow.append(resizeHandles);
  let selectionHoverFrame = null;

  function clearSelectionHover() {
    if (selectionHoverFrame !== null) cancelAnimationFrame(selectionHoverFrame);
    selectionHoverFrame = null;
    selectionHover.hidden = true;
    delete selectionHover.dataset.annotationId;
  }

  function previewSelection(event) {
    clearSelectionHover();
    if (!state.enabled || (state.tool !== "select" && !shiftSelectionActive) || event.pointerType !== "mouse"
      || event.buttons || drawingPointerId !== null || eventFromOverlayChrome(event)) return;
    const { clientX, clientY } = event;
    selectionHoverFrame = requestAnimationFrame(() => {
      selectionHoverFrame = null;
      // Match click selection exactly: the topmost owner annotation wins.
      const annotation = [...state.annotations].reverse().find(item => annotationHitByEraser(item, normalizedPoint({ clientX, clientY }), 12));
      if (!annotation) return;
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      selectionHover.width = Math.round(innerWidth * ratio);
      selectionHover.height = Math.round(innerHeight * ratio);
      const visibleContext = context;
      context = selectionHover.getContext("2d");
      try {
        context.setTransform(ratio, 0, 0, ratio, 0, 0);
        const { left, right, top, bottom } = annotationBounds(annotation);
        const padding = Math.max(6, Number(annotation.width || 3) / 2 + 3);
        strokeSelectionOutline(left-padding,top-padding,Math.max(1,right-left)+padding*2,Math.max(1,bottom-top)+padding*2,context);
      } finally { context = visibleContext; }
      selectionHover.dataset.annotationId = annotation.id;
      selectionHover.hidden = false;
    });
  }

  const penCursor = document.createElement("div");
  penCursor.className = "vb-pen-cursor";
  penCursor.dataset.open = "false";
  penCursor.setAttribute("aria-hidden", "true");
  shadow.append(penCursor);

  const toolbar = document.createElement("div");
  toolbar.className = "vb-toolbar";
  toolbar.setAttribute("role", "toolbar");
  toolbar.setAttribute("aria-label", "Vibink drawing tools");
  const feedbackPanelId = `vibink-feedback-${randomUuid()}`;
  const inputModeId = `vibink-input-mode-${randomUuid()}`;
  const colorPanelId = `vibink-colors-${randomUuid()}`;
  const shapePanelId = `vibink-shapes-${randomUuid()}`;
  let shapeVariant = "rectangle";
  const logoUrl = chrome.runtime.getURL("vibink-mark.svg");
  toolbar.innerHTML = [
    "<div class='vb-toolbar-head'>",
    `<button type='button' class='vb-action vb-grip' data-action='info' title='Vibink · drag to move' aria-label='Vibink; drag to move toolbar' aria-controls='${feedbackPanelId}' aria-expanded='false' aria-pressed='false' data-unread='false' aria-describedby='${inputModeId}'><img class='vb-logo' src='${logoUrl}' alt='' draggable='false'><span class='vb-dot' data-connected='false' role='img' aria-label='Vibink bridge disconnected'></span><span class='vb-input-mode' id='${inputModeId}'>READY</span></button>`,
    labeledControl({ className: "vb-action", attributes: "data-action='close' title='Hide toolbar and stop sharing' aria-label='Hide toolbar and stop sharing'", icon: "close" }),
    "</div>",
    "<div class='vb-tool-grid'>",
    Object.entries(TOOL_META).filter(([tool]) => !["ellipse", "eraser"].includes(tool)).map(([tool, meta]) => labeledControl({
      className: "vb-tool",
      attributes: `data-tool='${tool}' title='${meta.label}${meta.shortcut ? ` (${meta.shortcut})` : ""}' aria-label='${meta.label}' aria-pressed='false'`,
      icon: meta.icon,
      label: meta.shortLabel,
    })).join(""),
    `<button type='button' class='vb-action' data-action='color' aria-label='Choose my annotation color' aria-controls='${colorPanelId}' aria-expanded='false' title='Choose my annotation color'><span class='vb-color-swatch' aria-hidden='true'></span><span class='vb-control-label'>Color</span></button>`,
    labeledControl({ className: "vb-tool", attributes: `data-tool='eraser' title='Eraser (${TOOL_META.eraser.shortcut}): hold or click again when selected to clear all annotations' aria-label='Eraser: hold or click again when selected to clear all annotations' aria-pressed='false'`, icon: "eraser", label: "Eraser" }),
    "</div>",
    "<div class='vb-action-grid vb-walkthrough-controls'>",
    labeledControl({ className: "vb-action", attributes: "data-action='undo' title='Undo my last annotation (Ctrl+Z)' aria-label='Undo my last annotation'", icon: "undo", label: "Undo" }),
    labeledControl({ className: "vb-action", attributes: "data-action='redo' title='Redo my last annotation (Ctrl+Shift+Z)' aria-label='Redo my last annotation'", icon: "redo", label: "Redo" }),
    labeledControl({ className: "vb-action", attributes: "data-action='diagnostics' title='Hold to share sanitized page errors for this session; release early to cancel' aria-label='Hold to share sanitized page errors for this session' aria-pressed='false'", icon: "diagnostics", label: "Errors" }),
    labeledControl({ className: "vb-action", attributes: "data-action='suggest' title='Click for copy alternatives; hold for visual suggestions' aria-label='Click for copy alternatives; hold for visual suggestions'", icon: "suggest", label: "Suggest" }),
    labeledControl({ className: "vb-action", attributes: "data-action='css' title='Open CSS draft editor for selected component' aria-label='Open CSS draft editor for selected component'", icon: "css", label: "CSS" }),
    "</div>",
  ].join("");
  // Keep the controls in screen space. The canvas, hit testing, and all
  // annotation geometry stay in the page's layout viewport coordinates.
  const controlsLayer = document.createElement("div");
  controlsLayer.style.cssText = "position:fixed;inset:0;pointer-events:none;transform-origin:0 0;z-index:4";
  shadow.append(controlsLayer);
  controlsLayer.append(toolbar);
  function syncControlZoom() {
    const { scale, offsetLeft, offsetTop } = visualViewport;
    controlsLayer.style.transform = scale === 1 ? "" :
      `translate(${offsetLeft}px,${offsetTop}px) scale(${1 / scale})`;
  }
  function controlRect(element) {
    const rect = element.getBoundingClientRect();
    const { scale, offsetLeft, offsetTop } = visualViewport;
    if (scale === 1) return rect;
    return new DOMRect((rect.left - offsetLeft) * scale, (rect.top - offsetTop) * scale,
      rect.width * scale, rect.height * scale);
  }
  const videoControls = globalThis.__VIBINK_VIDEO__.create({ toolbar, state, send, showToast, controlRect,
    toggleArea: () => walkthrough?.toggleRecording(), shortcuts: () => walkthrough?.shortcuts() });
  for (const button of toolbar.querySelectorAll("[data-tool]")) {
    const key = TOOL_META[button.dataset.tool].shortcut;
    button.setAttribute("aria-keyshortcuts", key);
    const hint = document.createElement("span");
    hint.className = "vb-key";
    hint.setAttribute("aria-hidden", "true");
    hint.textContent = key;
    button.append(hint);
  }
  const viewportStyle=document.createElement("style");
  viewportStyle.textContent=".vb-viewport-controls{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));border-bottom:1px solid #ffffff18}.vb-viewport-controls .vb-action{min-width:0;min-height:48px;padding:4px 0;gap:3px;border-radius:0}.vb-viewport-controls .vb-action[aria-pressed=true]{background:#7133c6;color:white}.vb-viewport-controls .vb-action:focus-visible{outline:2px solid #c4b5fd;outline-offset:-3px}";
  shadow.append(viewportStyle);
  viewportStyle.textContent += "@media(pointer:coarse){.vb-viewport-controls .vb-action{min-height:56px}}";
  for (const tool of Object.keys(COLOR_DEFAULTS)) {
    const button=toolbar.querySelector(`[data-tool='${tool}']`),icon=button?.querySelector(".vb-icon");
    if(!icon)continue;
    const slot=document.createElement("span");slot.className="vb-tool-icon";
    icon.replaceWith(slot);slot.append(icon);
    const dot=document.createElement("span");dot.className="vb-tool-color";dot.setAttribute("aria-hidden","true");slot.append(dot);
  }

  const areaActions = document.createElement("div");
  areaActions.className = "vb-area-actions"; areaActions.hidden = true;
  areaActions.setAttribute("role", "toolbar"); areaActions.setAttribute("aria-label", "Selected area actions");
  areaActions.innerHTML = [
    ["close", "close", "Close", "Clear area selection"],
    ["record", "recordArea", "Record", "Record selected area as a looping GIF"],
    ["snapshot", "snapshot", "Snapshot", "Hold selected area for your agent"],
    ["copy", "copyImage", "Copy", "Copy selected area image"],
    ["download", "download", "Download", "Download selected area as PNG"],
  ].map(([action, icon, label, title]) => labeledControl({ className: "vb-action", attributes: `data-area-action='${action}' title='${title}' aria-label='${title}'`, icon, label })).join("");
  shadow.append(areaActions);
  let areaCaptureBusy = false;
  let areaCaptureShared = false;
  let heldSnapshot = null, snapshotExpiry;
  function discardSnapshot() {
    clearTimeout(snapshotExpiry);
    heldSnapshot = null;
  }
  const captureControls = globalThis.__VIBINK_CAPTURE_CONTROLS__.create({ shadow, host, state, send, render, publishState, showToast,
    isBusy: () => areaCaptureBusy || Boolean(walkthrough?.summary()?.recording),
    onCommit: rect => { discardSnapshot(); walkthrough?.invalidate(); state.areaSelection.candidates = likelyTargetsInArea(rect); },
  });

  function positionAreaActions() {
    const rect = state.areaSelection?.rect;
    areaActions.hidden = !state.enabled || !rect || Boolean(state.draft?.type === "selection" && state.draft.dragging);
    if (areaActions.hidden) return;
    const w = areaActions.offsetWidth, h = areaActions.offsetHeight, gap = 8;
    const left = rect.x * innerWidth, top = rect.y * innerHeight;
    const right = left + rect.width * innerWidth, bottom = top + rect.height * innerHeight;
    const fitX = x => Math.max(gap, Math.min(innerWidth - w - gap, x));
    const fitY = y => Math.max(gap, Math.min(innerHeight - h - gap, y));
    const toolbarBox = toolbar.getBoundingClientRect();
    const candidates = [];
    for (const y of [bottom + gap, top - h - gap, bottom - h - gap]) {
      for (const x of [(left + right - w) / 2, left, right - w]) candidates.push({ x: fitX(x), y: fitY(y) });
    }
    candidates.push({ x:fitX(left - w - gap), y:fitY(bottom - h) }, { x:fitX(right + gap), y:fitY(bottom - h) });
    const overlap = (p, r) => Math.max(0, Math.min(p.x + w, r.right) - Math.max(p.x, r.left)) * Math.max(0, Math.min(p.y + h, r.bottom) - Math.max(p.y, r.top));
    candidates.sort((a,b) => (overlap(a,toolbarBox)*10 + overlap(a,{left,top,right,bottom})) - (overlap(b,toolbarBox)*10 + overlap(b,{left,top,right,bottom})));
    areaActions.style.left = `${candidates[0].x}px`; areaActions.style.top = `${candidates[0].y}px`;
  }

  async function captureAreaPng(action) {
    if (action !== "snapshot" && heldSnapshot?.area === state.areaSelection
        && heldSnapshot.expires > Date.now()) {
      areaCaptureShared = heldSnapshot.shared;
      return heldSnapshot.image;
    }
    const rect = { ...state.areaSelection.rect };
    const epoch = state.activationEpoch, revision = state.contextRevision;
    let sequence = state.sequence;
    const viewport = viewportFingerprint();
    const matches = () => state.enabled && state.activationEpoch === epoch && state.contextRevision === revision
      && state.sequence === sequence && viewportFingerprint() === viewport && JSON.stringify(state.areaSelection?.rect) === JSON.stringify(rect);
    const dataUrl = await captureControls.capture(rect, matches);
    const capturedAt = Date.now();
    const filename = globalThis.__VIBINK_CAPTURE_CONTROLS__.downloadFilename({ hostname:location.hostname, pathname:safeRoute(), capturedAt });
    // Send once; later state updates must not renew capture retention indefinitely.
    sequence = ++state.sequence;
    const shared = state.localOnly ? { ok: false } : await publishState(true, { captureConsented:true, captureDataUrl:dataUrl, captureRect:rect });
    areaCaptureShared = shared.ok === true && shared.ignoredAsStale !== true;
    if (!matches()) throw new Error("Selection changed. Take the snapshot again.");
    const bytes = Uint8Array.from(atob(dataUrl.split(",")[1]), character => character.charCodeAt(0));
    const image = { blob:new Blob([bytes], { type:"image/png" }), filename };
    if (action === "snapshot") {
      discardSnapshot();
      const expires = capturedAt + 120000;
      heldSnapshot = { image, expires, area:state.areaSelection, shared:areaCaptureShared };
      snapshotExpiry = setTimeout(discardSnapshot, Math.max(0, expires - Date.now()));
    }
    return image;
  }

  areaActions.addEventListener("click", async event => {
    const button = event.target.closest("[data-area-action]");
    if (!event.isTrusted || !button || !state.enabled || !state.areaSelection) return;
    const action = button.dataset.areaAction;
    if (action === "close") {
      walkthrough?.invalidate(); state.areaSelection = null; state.sequence++; render();
      toolbar.querySelector("[data-tool='select']").focus(); void publishState(true); return;
    }
    if (action === "record") { void walkthrough?.toggleRecording(); return; }
    if (areaCaptureBusy || walkthrough?.summary()?.recording) return;
    if (action === "copy" && (!navigator.clipboard?.write || typeof ClipboardItem === "undefined")) {
      showToast("Image copy is unavailable on this page. Use Download to save a PNG."); return;
    }
    areaCaptureBusy = true;
    areaCaptureShared = false;
    areaActions.querySelectorAll("button").forEach(control => { control.disabled = true; });
    let imagePromise;
    try {
      imagePromise = captureAreaPng(action);
      if (action === "copy") {
        // Start the clipboard operation within the trusted click, before capture awaits.
        imagePromise.catch(() => {});
        await navigator.clipboard.write([new ClipboardItem({ "image/png": imagePromise.then(capture => capture.blob) })]);
        showToast(state.localOnly ? "Selected area copied." : areaCaptureShared ? "Selected area copied and available to your agent." : "Selected area copied. Agent delivery failed; reconnect and retry.");
      } else if (action === "download") {
        const capture = await imagePromise, url = URL.createObjectURL(capture.blob);
        const link = document.createElement("a"); link.href = url; link.download = capture.filename;
        shadow.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
        showToast(state.localOnly ? "Selected area saved." : areaCaptureShared ? "Selected area saved and available to your agent." : "Selected area saved. Agent delivery failed; reconnect and retry.");
      } else {
        await imagePromise;
        showToast(areaCaptureShared ? "Snapshot held for your agent." : "Snapshot could not reach your agent. Reconnect and retry.");
      }
    } catch (error) {
      showToast(error.name === "NotAllowedError" ? "Chrome blocked image copy. Use Download to save a PNG." : error.message || "Snapshot failed.");
    } finally { await imagePromise?.catch(() => {}); areaCaptureBusy = false; areaActions.querySelectorAll("button").forEach(control => { control.disabled = false; }); captureControls.refresh(); }
  });

  const colorPanel = document.createElement("section");
  colorPanel.id = colorPanelId;
  colorPanel.className = "vb-panel vb-color-panel";
  colorPanel.hidden = true;
  colorPanel.setAttribute("aria-label", "Annotation colors");
  const annotationColors = [
    "#ddd6fe", "#bae6fd", "#bbf7d0", "#fef08a", "#fed7aa", "#fecaca",
    "#a78bfa", "#38bdf8", "#34d399", "#facc15", "#fb923c", "#ef4444",
    "#7c3aed", "#2563eb", "#059669", "#ca8a04", "#ea580c", "#b91c1c",
    "#ec4899", "#06b6d4", "#9ca3af", "#4b5563", "#ffffff", "#111113",
  ];
  const swatchInk = color => {
    const [r,g,b]=[1,3,5].map(index=>parseInt(color.slice(index,index+2),16));
    return r*.299+g*.587+b*.114>150 ? "#17111f" : "#ffffff";
  };
  colorPanel.innerHTML = `<div class='vb-panel-head'><span class='vb-color-bucket' aria-hidden='true'>${iconSvg("bucket")}</span><input class='vb-color-hex' aria-label='Custom hex color' type='text' maxlength='7' value='#a78bfa' spellcheck='false' autocomplete='off' pattern='#[0-9a-fA-F]{6}'><button type='button' class='vb-panel-close' data-panel-close='color' aria-label='Close annotation colors'>${iconSvg("close")}</button></div><div class='vb-panel-body'><div class='vb-palette'>${annotationColors.map((color) => `<button type='button' data-annotation-color='${color}' aria-label='Use ${color}' aria-pressed='false' title='${color}' style='background:${color};color:${swatchInk(color)}'>${iconSvg("bucket")}</button>`).join("")}</div></div>`;
  controlsLayer.append(colorPanel);
  const thicknessControl = document.createElement("label");
  thicknessControl.className = "vb-thickness";
  thicknessControl.innerHTML = "<input class='vb-thickness-input' type='range' min='1' max='32' step='1' aria-label='Stroke thickness'>";
  colorPanel.append(thicknessControl);
  const thicknessInput = thicknessControl.querySelector("input");
  const shapePanel = document.createElement("section");
  shapePanel.id = shapePanelId;
  shapePanel.className = "vb-panel vb-shape-picker";
  shapePanel.hidden = true;
  shapePanel.setAttribute("aria-label", "Shape options");
  shapePanel.innerHTML = [["rectangle", "Rectangle", "squareRectangle"], ["rounded", "Rounded rectangle", "roundedRectangle"], ["circle", "Circle", "circle"]].map(([value, label, icon]) => `<button type='button' class='vb-action' data-shape='${value}' title='${label}' aria-label='${label}' aria-pressed='${value === shapeVariant}'>${iconSvg(icon)}</button>`).join("");
  controlsLayer.append(shapePanel);
  const selectButton = toolbar.querySelector("[data-tool='select']");
  const selectPanel = document.createElement("section");
  selectPanel.className = "vb-panel vb-select-options"; selectPanel.id = `vibink-select-${randomUuid()}`; selectPanel.hidden = true;
  selectPanel.setAttribute("aria-label", "Selection options");
  selectPanel.innerHTML = `<div class='vb-panel-head'><span class='vb-panel-title'>Select</span><button type='button' class='vb-panel-close' data-panel-close='select' aria-label='Close selection options'>${iconSvg("close")}</button></div><button type='button' class='vb-stylus-setting' data-action='stylus' aria-label='Separate pen tool' aria-pressed='false'><span>Separate pen tool</span><span class='vb-setting-switch' aria-hidden='true'></span></button>`;
  controlsLayer.append(selectPanel);
  selectButton.setAttribute("aria-controls",selectPanel.id); selectButton.setAttribute("aria-expanded","false");
  selectButton.title = "Select (V) · click again or hold for pen options";
  selectButton.insertAdjacentHTML("beforeend","<span class='vb-dropdown-caret' aria-hidden='true'></span>");
  const shapeButton = toolbar.querySelector("[data-tool='rectangle']");
  shapeButton.setAttribute("aria-controls", shapePanelId);
  shapeButton.setAttribute("aria-expanded", "false");
  const rulerLabels = document.createElement("div");
  rulerLabels.className = "vb-ruler-labels";
  shadow.append(rulerLabels);
  const selectedAnnotationIds = new Set();

  const feedbackPanel = document.createElement("section");
  feedbackPanel.id = feedbackPanelId;
  feedbackPanel.className = "vb-panel vb-feedback-panel";
  feedbackPanel.hidden = true;
  feedbackPanel.setAttribute("role", "region");
  feedbackPanel.setAttribute("aria-label", "Assistant feedback and visual proposal status");
  feedbackPanel.innerHTML = [
    "<div class='vb-panel-head'><span class='vb-panel-title'>Vibink</span>",
    `<button class='vb-panel-close' type='button' data-panel-close='feedback' title='Dismiss feedback panel' aria-label='Dismiss feedback panel'>${iconSvg("close")}</button></div>`,
    "<div class='vb-panel-body'>",
    `<div class='vb-panel-status' data-info-only role='status' aria-live='polite'>${DEFAULT_STATUS}</div>`,
    "<p class='vb-panel-copy' data-feedback-message hidden></p>",
    "<p class='vb-panel-copy' data-proposal-status hidden></p>",
    "<div class='vb-panel-status' data-completion-prompt hidden>",
    "<p class='vb-panel-copy' data-completion-message>Is this good enough?</p>",
    "<div class='vb-css-actions'>",
    `<button type='button' data-completion-response='needs_tweaks'>${iconSvg("reject")} Needs tweaks</button>`,
    `<button type='button' data-completion-response='approved'>${iconSvg("approve")} Looks good</button>`,
    "</div></div>",
    "<p class='vb-panel-note' data-review-scope hidden>Visual approval does not authorize source edits.</p>",
    "</div>",
  ].join("");
  controlsLayer.append(feedbackPanel);

  const proposalFrame = document.createElement("div");
  proposalFrame.className = "vb-proposal";
  proposalFrame.hidden = true;
  proposalFrame.setAttribute("role", "dialog");
  proposalFrame.setAttribute("aria-label", "Temporary visual proposal");
  proposalFrame.innerHTML = [
    "<div class='vb-proposal-head'>",
    "<span class='vb-proposal-kicker'>DRAFT</span>",
    "<input class='vb-proposal-label' type='text' maxlength='120' aria-label='Proposal label'>",
    "</div>",
    "<div class='vb-proposal-actions'>",
    `<button class='vb-proposal-action' type='button' data-decision='approved' aria-label='Approve visual proposal'>${iconSvg("approve")}<span>Approve</span></button>`,
    `<button class='vb-proposal-action' type='button' data-decision='rejected' aria-label='Reject visual proposal'>${iconSvg("reject")}<span>Reject</span></button>`,
    "</div>",
    `<button class='vb-proposal-resize' type='button' aria-label='Resize visual proposal' title='Drag to resize'>${iconSvg("resize")}</button>`,
  ].join("");
  proposalLayer.append(proposalFrame);

  const cssPanel = document.createElement("section");
  cssPanel.className = "vb-panel vb-css-panel";
  cssPanel.hidden = true;
  cssPanel.setAttribute("role", "dialog");
  cssPanel.setAttribute("aria-label", "CSS draft editor");
  cssPanel.innerHTML = [
    "<div class='vb-panel-head' data-css-drag><span class='vb-panel-title'>CSS preview</span>",
    `<button class='vb-panel-close' type='button' data-panel-close='css' title='Cancel CSS draft' aria-label='Cancel CSS draft'>${iconSvg("close")}</button></div>`,
    "<div class='vb-panel-body'>",
    "<p class='vb-panel-note'>Preview on this page. Send to your agent to change the code.</p>",
    ...Object.entries(CSS_DRAFT_FIELDS).map(([name, meta]) => (
      `<label class='vb-css-field'><span>${meta.label}</span><input type='range' data-css-range='${name}' min='${meta.min}' max='${meta.max}' step='${meta.step}'><input type='number' data-css-number='${name}' min='${meta.min}' max='${meta.max}' step='${meta.step}' aria-label='${meta.label} pixels'></label>`
    )),
    `<label class='vb-css-field'><span>Color</span><select data-css-color aria-label='Border color'>${ASSISTANT_COLORS.map((color) => `<option value='${color}'>${color}</option>`).join("")}</select></label>`,
    "<div class='vb-panel-status' data-css-status role='status' aria-live='polite'></div>",
    "<div class='vb-css-actions'><button type='button' data-css-action='reset'>Reset</button><button type='button' data-css-action='cancel'>Cancel</button><button type='button' data-css-action='submit'>Send to agent</button></div>",
    "</div>",
  ].join("");
  controlsLayer.append(cssPanel);

  const toast = document.createElement("div");
  toast.className = "vb-toast";
  toast.setAttribute("role", "status");
  controlsLayer.append(toast);

  const textEditor = document.createElement("input");
  textEditor.className = "vb-text-editor";
  textEditor.type = "text";
  textEditor.maxLength = 300;
  textEditor.placeholder = "Type a note, then press Enter";
  textEditor.hidden = true;
  shadow.append(textEditor);

  const bridgeDot = toolbar.querySelector(".vb-dot");
  const inputModeCue = toolbar.querySelector(".vb-input-mode");
  const statusText = feedbackPanel.querySelector(".vb-panel-status");
  const feedbackMessage = feedbackPanel.querySelector("[data-feedback-message]");
  const proposalStatus = feedbackPanel.querySelector("[data-proposal-status]");
  const completionPrompt = feedbackPanel.querySelector("[data-completion-prompt]");
  const completionMessage = feedbackPanel.querySelector("[data-completion-message]");
  const infoButton = toolbar.querySelector("[data-action='info']");
  const suggestButton = toolbar.querySelector("[data-action='suggest']");
  const cssButton = toolbar.querySelector("[data-action='css']");
  const colorInput = colorPanel.querySelector(".vb-color-hex");
  const colorButton = toolbar.querySelector("[data-action='color']");
  const diagnosticsButton = toolbar.querySelector("[data-action='diagnostics']");
  let toastTimer = null;
  let publishTimer = null;
  let assistantOverlayExpiryTimer = null;
  let proposalExpiryTimer = null;
  const runStateChange = createSerialQueue();
  let bridgeProbeRevision = 0;
  let completedBridgeProbeRevision = 0;
  let bridgeFailures = 0;
  const reviewControls = globalThis.__VIBINK_REVIEW__.createReviewControls({
    root: feedbackPanel,
    onViewChange: setReviewView,
    onIntent: submitReviewIntent,
  });
  let polling = false;
  let feedbackPollTimer = null;
  let lastPublishedDrawing = false;
  let textAnchor = null;
  let drawingPointerId = null;
  let drawingWithTouch = false;
  let touchPan = null;
  let lineStartId = null;
  let shiftSelectionActive = false;
  let lastPointerType = "mouse";
  let stylusTool = "pen";
  let stylusEnabled = false;
  let stylusManualOverride = false;
  let stylusDrawing = false;
  let penPreviewTool = null;
  let lastPenActivity = Number.NEGATIVE_INFINITY;
  let penCompatibilityTimer = null;
  let strokeRenderFrame = null;
  let arrowFrame = null;
  let pendingViewportInvalidation = false;
  let lastViewportFingerprint = viewportFingerprint();
  let overlayIntegrityFailures = 0;
  let cssDraftPublishTimer = null;
  let temporarySelectTool = null;
  let temporarySelectPointerId = null;
  let temporaryEraserTool = null;
  let temporaryEraserPointerId = null;
  let penBarrelContextMenuUntil = 0;
  let penBarrelContextMenuPoint = null;
  let selectionDashOffset = 0;
  const reducedMotionQuery = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)") || null;
  reducedMotionQuery?.addEventListener?.("change", () => repaintOutlines(true));
  let proposalDrag = null;
  let lastAppliedCompletionId = "";
  let lastNavigationFingerprint = navigationFingerprint();

  function showToast(message, duration = 2600) {
    toast.textContent = redact(message, 260);
    toast.dataset.open = "true";
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.dataset.open = "false"; }, duration);
  }

  function normalStatus() {
    return state.assistantMessage || DEFAULT_STATUS;
  }

  function positionPanel(panel) {
    if (!panel || panel.hidden) return;
    const toolbarRect = controlRect(toolbar);
    const width = Math.min(panel.offsetWidth || 310, Math.max(220, window.innerWidth - 16));
    const left = toolbarRect.left >= width + 12
      ? toolbarRect.left - width - 8
      : Math.min(window.innerWidth - width - 8, toolbarRect.right + 8);
    panel.style.left = Math.max(8, left) + "px";
    panel.style.top = Math.max(8, Math.min(window.innerHeight - (panel.offsetHeight || 200) - 8, toolbarRect.top)) + "px";
    if (panel === colorPanel) {
      const panelRect = controlRect(panel);
      const trigger = controlRect(colorButton);
      if (panelRect.right > toolbarRect.left && panelRect.left < toolbarRect.right) {
        if (trigger.bottom + panelRect.height + 16 <= window.innerHeight) panel.style.top = `${trigger.bottom + 8}px`;
        else if (trigger.top - panelRect.height >= 16) panel.style.top = `${trigger.top - panelRect.height - 8}px`;
      }
    }
  }

  function setInfoUnread(unread) {
    infoButton.dataset.unread = String(Boolean(unread));
    infoButton.title = unread ? "Vibink · unread updates · drag to move" : "Vibink · drag to move";
    infoButton.setAttribute("aria-label", infoButton.title);
  }

  function setFeedbackPanel(open) {
    const next = Boolean(open);
    feedbackPanel.hidden = !next;
    feedbackPanel.setAttribute("aria-label", "Agent feedback");
    feedbackPanel.querySelector(".vb-panel-title").textContent = "Agent feedback";
    infoButton.setAttribute("aria-expanded", String(next));
    infoButton.setAttribute("aria-pressed", String(next));
    updateFeedbackPanel();
    if (next) {
      setInfoUnread(false);
      positionPanel(feedbackPanel);
    }
  }

  function updateFeedbackPanel() {
    updateReviewControls();
    statusText.hidden = [DEFAULT_STATUS, DISCONNECTED_STATUS].includes(statusText.textContent);
    reviewControls.element.hidden = !state.request;
    feedbackMessage.textContent = state.assistantMessage;
    feedbackMessage.hidden = !state.assistantMessage || state.assistantMessage === statusText.textContent;
    proposalStatus.textContent = state.activeProposal
      ? `Active draft: ${state.activeProposal.label}. Drag or resize it, then Approve or Reject.`
      : state.proposalResponse
        ? `Last draft response: ${state.proposalResponse.status}.`
        : "";
    proposalStatus.hidden = !proposalStatus.textContent;
    feedbackPanel.querySelector("[data-review-scope]").hidden = !(state.activeProposal || state.activeCompletionRequest || state.request);
    completionPrompt.hidden = !state.activeCompletionRequest;
    completionMessage.textContent = state.activeCompletionRequest?.message || "Is this good enough?";
    if (!feedbackPanel.hidden) setInfoUnread(false);
  }

  function updateReviewControls(connectionState) {
    reviewControls.update({
      selectionLabel: state.selectedTarget?.selector || (state.areaSelection ? "Selected area" : state.annotations.length ? `${state.annotations.length} annotations` : ""),
      canStart: Boolean(state.selectedTarget || state.areaSelection || state.annotations.length),
      request: state.request,
      connectionState: connectionState || (state.bridgeConnected ? (bridgeFailures ? "retrying" : "ready") : "disconnected"),
      previewAvailable: Boolean(state.request && (state.assistantOverlays.length || state.assistantAnnotations.length
        || state.activeProposal || (state.cssDraft && state.cssDraft === state.requestPreviewDraft))),
      previewView: state.previewView,
      pendingIntent: state.ownerReviewIntent,
    });
    assistantOverlayLayer.style.visibility = state.previewView === "original" ? "hidden" : "";
    proposalLayer.style.visibility = state.previewView === "original" ? "hidden" : "";
  }

  async function startVisualRequest() {
    if (!state.enabled || !state.bridgeConnected || drawingPointerId !== null) return false;
    const activationEpoch = state.activationEpoch;
    const published = await publishState(true);
    if (!published.ok || !state.enabled || state.activationEpoch !== activationEpoch) return false;
    const contextRevision = state.contextRevision;
    const expectedSequence = state.sequence;
    const targetLabel = state.selectedTarget?.selector || "Selected page context";
    const previewDraft = state.cssDraft;
    const previewFingerprint = JSON.stringify(serializeCssDraft());
    const result = await send({
      type: "VIBINK_BRIDGE_REQUEST", pageInstanceId: state.pageInstanceId, activationEpoch,
      path: "/browser/request",
      options: { method: "POST", timeoutMs: 3200, body: {
        pageInstanceId: state.pageInstanceId, activationEpoch, contextRevision, expectedSequence,
      } },
    });
    if (!state.enabled || state.activationEpoch !== activationEpoch || state.contextRevision !== contextRevision) return false;
    if (!result.ok || !result.request) return false;
    if (Number.isSafeInteger(result.feedbackRevision) && result.feedbackRevision < state.feedbackRevision) return false;
    if (Number.isSafeInteger(result.feedbackRevision)) state.feedbackRevision = Math.max(state.feedbackRevision, result.feedbackRevision);
    state.request = { ...result.request, targetLabel };
    state.requestPreviewDraft = state.cssDraft === previewDraft
      && JSON.stringify(serializeCssDraft()) === previewFingerprint ? previewDraft : null;
    state.ownerReviewIntent = null;
    state.assistantAnnotations = [];
    state.assistantOverlays = [];
    state.assistantMessage = "";
    clearActiveProposal();
    state.activeCompletionRequest = null;
    setReviewView("preview", { requestId: state.request.requestId });
    renderAssistantOverlays();
    updateFeedbackPanel();
    showToast("Suggestions requested. Continue with your agent.");
    return true;
  }

  function setReviewView(view, { requestId }) {
    if (state.request?.requestId !== requestId || !["original", "preview"].includes(view)) return false;
    const draft = state.cssDraft === state.requestPreviewDraft ? state.cssDraft : null;
    if (draft?.element?.isConnected && view !== state.previewView) {
      if (view === "original") {
        if (draft.lastWritten && JSON.stringify(captureInlineCss(draft.element)) !== JSON.stringify(draft.lastWritten)) {
          cancelCssDraft();
          showToast("The page changed since the preview. The draft was cancelled to preserve that change.");
          updateReviewControls();
          return false;
        }
        restoreInlineCss(draft.element, draft.original, draft.lastWritten);
        draft.compareOriginal = captureInlineCss(draft.element);
      } else {
        if (!draft.compareOriginal || JSON.stringify(captureInlineCss(draft.element)) !== JSON.stringify(draft.compareOriginal)) {
          cancelCssDraft();
          showToast("The page changed during comparison. Select the component again before previewing.");
          return false;
        }
        applyCssDraftPreview();
      }
    }
    state.previewView = view;
    refreshSelectedTarget();
    render();
    updateReviewControls();
    return true;
  }

  async function submitReviewIntent({ requestId, action }) {
    if (!state.enabled || !state.bridgeConnected || state.request?.requestId !== requestId
      || !["keep", "request_changes", "revert"].includes(action)) return false;
    const intent = { intentId: randomUuid(), requestId, action };
    state.ownerReviewIntent = intent;
    state.sequence += 1;
    const result = await publishState(true);
    if (state.request?.requestId !== requestId) return false;
    if (!result.ok && state.ownerReviewIntent === intent) state.ownerReviewIntent = null;
    updateReviewControls();
    return result.ok;
  }

  function updateBridgeConnection(connected, probeRevision) {
    if (probeRevision < completedBridgeProbeRevision) return false;
    completedBridgeProbeRevision = probeRevision;
    const nextConnected = Boolean(connected);
    bridgeFailures = nextConnected ? 0 : bridgeFailures + 1;
    updateReviewControls(nextConnected ? "ready" : bridgeFailures < 2 ? "retrying" : "disconnected");
    const wasConnected = state.bridgeConnected;
    const diagnosticsWereEnabled = state.diagnosticsEnabled;
    if (!nextConnected) stopDiagnostics("");
    if (!nextConnected && wasConnected && bridgeFailures < 2) return false;
    state.bridgeConnected = nextConnected;
    if (!nextConnected) copyPreview?.reset();
    bridgeDot.dataset.connected = String(nextConnected);
    bridgeDot.title = nextConnected ? "Vibink bridge connected" : "Waiting for the local bridge; reconnecting automatically";
    bridgeDot.setAttribute("aria-label", bridgeDot.title);

    if (nextConnected) {
      if (!wasConnected) statusText.textContent = normalStatus();
      return true;
    }

    statusText.textContent = DISCONNECTED_STATUS;
    if (wasConnected) {
      showToast(
        "Vibink is waiting for the local bridge and will reconnect automatically."
          + (diagnosticsWereEnabled ? " Diagnostics sharing stopped." : ""),
        5200,
      );
    }
    return true;
  }

  function viewportFingerprint() {
    const { scale, offsetLeft, offsetTop } = visualViewport;
    return `${window.innerWidth}x${window.innerHeight}:${Math.round(window.scrollX)}:${Math.round(window.scrollY)}:${scale}:${offsetLeft}:${offsetTop}`;
  }

  function eventFromOverlayChrome(event) {
    const path = event.composedPath();
    if (!path.includes(host) || path.includes(canvas)) return false;
    // Window listeners see only the host of a closed shadow root. Hit-test inside
    // that root to distinguish the ink canvas from toolbar/panel controls.
    if (Number.isFinite(event.clientX) && Number.isFinite(event.clientY)) {
      return shadow.elementFromPoint(event.clientX, event.clientY) !== canvas;
    }
    return true;
  }

  function withinPenCompatibilityWindow() {
    return stylusDrawing || (performance.now() - lastPenActivity < PEN_MOUSE_COMPATIBILITY_WINDOW_MS);
  }

  function isCompatibilityMouse(event) {
    return event.pointerType === "mouse" && withinPenCompatibilityWindow();
  }

  function markPenActivity() {
    lastPenActivity = performance.now();
    if (penCompatibilityTimer) clearTimeout(penCompatibilityTimer);
    penCompatibilityTimer = setTimeout(() => {
      penCompatibilityTimer = null;
      if (drawingPointerId !== null || stylusDrawing) return;
      syncCanvasHitTesting();
    }, PEN_MOUSE_COMPATIBILITY_WINDOW_MS);
  }

  function registerStylusFromEvent(event) {
    if (event.pointerType !== "pen") return;
    markPenActivity();
    if (stylusManualOverride || stylusEnabled) return;
    stylusEnabled = true;
    updateToolUi();
    showToast("Pen keeps its own tool. Fingers and mouse can still use Interact.", 4200);
    state.sequence += 1;
    schedulePublish();
  }

  function toggleStylusEnabled() {
    stylusManualOverride = true;
    stylusEnabled = !stylusEnabled;
    if (!stylusEnabled) stylusDrawing = false;
    updateToolUi();
    showToast(stylusEnabled
      ? "Stylus on — pen keeps its own tool."
      : "Stylus off — pen uses the same tool as mouse.", 4200);
    state.sequence += 1;
    schedulePublish();
  }

  function shiftOnly(event) {
    return event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey;
  }

  function isInkTool(tool) {
    return tool === "pen" || tool === "highlighter";
  }

  function resolvePointerTool(event) {
    const tool = pointerToolWithoutShift(event);
    return shiftOnly(event) && !isInkTool(tool) ? "select" : tool;
  }

  function pointerToolWithoutShift(event) {
    if (temporaryEraserTool) return "eraser";
    if (temporarySelectTool) return "select";
    if (isCompatibilityMouse(event)) return null;
    if (event.pointerType === "pen") {
      if (!stylusEnabled) return state.tool;
      if (penEraserRequested(event)) return "eraser";
      if (penBarrelSelectRequested(event)) return "select";
      return STYLUS_TOOLS.has(stylusTool) ? stylusTool : "pen";
    }
    return state.tool;
  }

  function queueStrokeRender() {
    if (strokeRenderFrame !== null) return;
    const queuedAt = performance.now();
    strokeRenderFrame = requestAnimationFrame(() => {
      strokeRenderFrame = null;
      if (state.draft?.points) paintStroke();
      else render();
      localMetrics.record("inputToFrameMs", performance.now() - queuedAt);
    });
  }

  function cancelStrokeRenderFrame() {
    if (strokeRenderFrame === null) return;
    cancelAnimationFrame(strokeRenderFrame);
    strokeRenderFrame = null;
  }

  function suppressTouchDuringPenStroke(event) {
    if (!stylusDrawing) return false;
    event.preventDefault();
    event.stopImmediatePropagation();
    return true;
  }

  function movePenCursor(event) {
    penCursor.style.transform = `translate3d(${event.clientX}px,${event.clientY}px,0) translate(-50%,-50%)`;
  }

  function updatePenTip(tool) {
    const hasInk = coloredTool(tool) !== null;
    penPreviewTool = tool;
    penCursor.style.setProperty("--tip-size", `${hasInk ? toolWidths[tool] ?? 3 : 12}px`);
    penCursor.style.backgroundColor = hasInk ? colorForTool(tool) : "transparent";
  }

  function leavePenSurface() {
    if (!penPreviewTool) return;
    penPreviewTool = null;
    penCursor.dataset.open = "false";
    syncCanvasHitTesting();
  }

  function syncCanvasHitTesting() {
    // A finger has no hover event. The canvas must already own touch-action
    // before pointerdown, including the first contact after the pen leaves.
    const toolWantsInput = state.enabled && state.tool !== "hand";
    const penTipDown = state.enabled && (stylusDrawing || (lastPointerType === "pen" && drawingPointerId !== null));
    // Keep the canvas under the pen between strokes, even when the pen is
    // stationary. A timer would expose the page's :hover and native tooltips.
    const capturePen = state.enabled && (penPreviewTool !== null || penTipDown);
    const captureInk = toolWantsInput || capturePen;
    canvas.style.pointerEvents = captureInk ? "auto" : "none";
    canvas.style.cursor = captureInk
      ? (capturePen ? "none" : state.tool === "select" || shiftSelectionActive ? "pointer" : "default")
      : "default";
    if (!state.enabled || (state.tool !== "select" && !shiftSelectionActive)) clearSelectionHover();
  }

  function requestViewportInvalidation() {
    const next = viewportFingerprint();
    if (next === lastViewportFingerprint) return;
    if (drawingPointerId !== null) {
      pendingViewportInvalidation = true;
      return;
    }
    const preserveInk = lastViewportFingerprint.split(":")[0] === next.split(":")[0];
    lastViewportFingerprint = next;
    pendingViewportInvalidation = false;
    advanceContext({ preserveSelection: true, preserveInk, preserveArrows: true });
    schedulePublish();
  }

  function flushPendingViewportInvalidation() {
    if (drawingPointerId !== null || !pendingViewportInvalidation) return;
    pendingViewportInvalidation = false;
    const next = viewportFingerprint();
    const preserveInk = lastViewportFingerprint.split(":")[0] === next.split(":")[0];
    lastViewportFingerprint = next;
    advanceContext({ preserveSelection: true, preserveInk, preserveArrows: true });
    schedulePublish();
  }

  function updateInputMode(label) {
    if (inputModeCue.textContent === label) return;
    inputModeCue.textContent = label;
    inputModeCue.title = label.toLowerCase();
  }

  function updateToolUi() {
    toolbar.querySelectorAll("[data-tool]").forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.tool === state.tool));
      button.dataset.stylus = String(stylusEnabled && button.dataset.tool === stylusTool && button.dataset.tool !== "hand");
    });
    const stylusButton = selectPanel.querySelector("[data-action='stylus']");
    if (stylusButton) stylusButton.setAttribute("aria-pressed", String(stylusEnabled));
    if (penPreviewTool) {
      const tool = resolvePointerTool({ pointerType: "pen" });
      if (tool === "hand") leavePenSurface();
      else updatePenTip(tool);
    }
    syncCanvasHitTesting();
    if (!temporarySelectTool && !temporaryEraserTool) {
      updateInputMode(state.tool === "hand" ? "PAGE" : "PEN / MOUSE");
    }
  }

  function updatePointerAffordance(event) {
    if (!state.enabled) {
      penCursor.dataset.open = "false";
      return;
    }
    if (event.pointerType === "touch") {
      if (touchPan || stylusDrawing || (penPreviewTool && state.tool !== "hand")) return;
      lastPointerType = "touch";
      leavePenSurface();
      updateInputMode(state.tool === "hand" ? "TOUCH · PAGE" : "TOUCH · " + state.tool.toUpperCase());
      return;
    }
    if (isCompatibilityMouse(event)) return;
    lastPointerType = event.pointerType;
    if (event.pointerType === "pen") {
      registerStylusFromEvent(event);
      const penTool = resolvePointerTool(event) || stylusTool;
      updateInputMode(`PEN · ${String(penTool).toUpperCase()}`);
      if (penTool === "hand") {
        leavePenSurface();
        syncCanvasHitTesting();
        return;
      }
      movePenCursor(event);
      if (penPreviewTool !== penTool) {
        updatePenTip(penTool);
        penCursor.dataset.open = "true";
        syncCanvasHitTesting();
      }
      return;
    }
    leavePenSurface();
    syncCanvasHitTesting();
    updateInputMode(state.tool === "hand" ? "MOUSE · PAGE" : "MOUSE · INK");
  }

  function resizeCanvas() {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    canvas.style.width = width + "px";
    canvas.style.height = height + "px";
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    render();
  }

  function pixel(point) {
    return {
      // Offscreen coordinates must stay offscreen, not stick to the viewport edge.
      x: (point?.x ?? 0) * window.innerWidth,
      y: (point?.y ?? 0) * window.innerHeight,
    };
  }

  function annotationStart(annotation) {
    if (annotation?.start) return annotation.start;
    if (annotation?.anchor) return annotation.anchor;
    if (Number.isFinite(Number(annotation?.x)) && Number.isFinite(Number(annotation?.y))) {
      return { x: annotation.x, y: annotation.y };
    }
    return annotation?.points?.[0] || { x: 0, y: 0 };
  }

  function annotationEnd(annotation) {
    if (annotation?.end) return annotation.end;
    if (Number.isFinite(Number(annotation?.x2)) && Number.isFinite(Number(annotation?.y2))) {
      return { x: annotation.x2, y: annotation.y2 };
    }
    const points = annotation?.points;
    return (Array.isArray(points) ? points[points.length - 1] : null) || annotationStart(annotation);
  }

  function distanceToSegment(point, start, end) {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    if (dx === 0 && dy === 0) return Math.hypot(point.x - start.x, point.y - start.y);
    const amount = clamp(
      ((point.x - start.x) * dx + (point.y - start.y) * dy) / (dx * dx + dy * dy),
    );
    return Math.hypot(point.x - (start.x + amount * dx), point.y - (start.y + amount * dy));
  }

  function annotationHitByEraser(annotation, point, radiusPx = 18) {
    const eraserPoint = pixel(point);
    const annotationRadius = radiusPx + clamp(annotation?.width ?? 3, 1, 32) / 2;
    if (!anchors.visible(annotation, eraserPoint, annotationRadius)) return false;
    const points = Array.isArray(annotation?.points) ? annotation.points.map(pixel) : [];
    if (points.length === 1) return Math.hypot(eraserPoint.x - points[0].x, eraserPoint.y - points[0].y) <= annotationRadius;
    for (let index = 1; index < points.length; index += 1) {
      if (distanceToSegment(eraserPoint, points[index - 1], points[index]) <= annotationRadius) return true;
    }

    if (points.length) return false;
    const start = pixel(annotationStart(annotation));
    const end = pixel(annotationEnd(annotation));
    if (["arrow", "laser", "ruler"].includes(annotation?.type)) {
      return distanceToSegment(eraserPoint, start, end) <= annotationRadius;
    }

    const left = Math.min(start.x, end.x) - annotationRadius;
    const right = Math.max(start.x, end.x) + annotationRadius;
    const top = Math.min(start.y, end.y) - annotationRadius;
    const bottom = Math.max(start.y, end.y) + annotationRadius;
    if (["rectangle", "ellipse", "circle"].includes(annotation?.type)) {
      return eraserPoint.x >= left && eraserPoint.x <= right && eraserPoint.y >= top && eraserPoint.y <= bottom;
    }
    if (annotation?.type === "text") {
      const fontSize = clamp(annotation.fontSize ?? 15, 8, 72);
      context.save(); context.font = `700 ${fontSize}px Inter, system-ui, sans-serif`;
      const textWidth = context.measureText(redact(annotation.text, 300)).width;
      context.restore();
      return eraserPoint.x >= start.x - annotationRadius
        && eraserPoint.x <= start.x + textWidth + annotationRadius
        && eraserPoint.y >= start.y - annotationRadius
        && eraserPoint.y <= start.y + fontSize + annotationRadius;
    }
    return distanceToSegment(eraserPoint, start, end) <= annotationRadius;
  }

  function eraseUserAnnotationsAt(point) {
    if (state.draft?.type !== "eraser" || !state.annotations.length) return;
    const remaining = state.annotations.filter((annotation) => !annotationHitByEraser(annotation, point));
    if (remaining.length === state.annotations.length) return;
    if (!state.draft.historySaved) {
      // A second finger can turn a live touch erase into a scroll. Keep
      // the original undo and redo stacks, even when history is full.
      if (drawingWithTouch) {
        state.draft.beforeErase = {
          annotations: state.annotations, history: state.history.slice(), redo: state.redo, lineStartId,
        };
      }
      addHistory();
      state.draft.historySaved = true;
    }
    state.draft.changed = true;
    state.annotations = remaining;
    queueStrokeRender();
  }

  function applyStroke(annotation) {
    context.lineCap = "round";
    context.lineJoin = "round";
    context.strokeStyle = annotation.color || "#a78bfa";
    context.fillStyle = annotation.color || "#a78bfa";
    const requestedWidth = clamp(annotation.width ?? (annotation.type === "highlighter" ? 14 : 3), 1, 32);
    context.lineWidth = requestedWidth;
    context.globalAlpha = annotation.type === "highlighter"
      ? Math.min(0.35, clamp(annotation.opacity ?? 0.28, 0.05, 1))
      : clamp(annotation.opacity ?? (annotation.source === "assistant" ? 0.9 : 1), 0.05, 1);
    context.setLineDash(annotation.source === "assistant" && annotation.type !== "laser" ? [7, 5] : []);
    if (annotation.type === "laser") {
      context.shadowColor = annotation.color || "#fb7185";
      context.shadowBlur = 12;
      context.lineWidth = Math.max(3, requestedWidth);
    }
  }

  function measurementForAnnotation(annotation) {
    const start = pixel(annotationStart(annotation));
    const end = pixel(annotationEnd(annotation));
    const cssPixels = Math.hypot(end.x - start.x, end.y - start.y);
    const rootFontPx = Math.max(1, Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16);
    const targetFontPx = state.selectedElement?.isConnected
      ? Number.parseFloat(getComputedStyle(state.selectedElement).fontSize)
      : Number.NaN;
    return {
      cssPixels,
      rootFontPx,
      rem: cssPixels / rootFontPx,
      targetFontPx: Number.isFinite(targetFontPx) && targetFontPx > 0 ? targetFontPx : null,
      em: Number.isFinite(targetFontPx) && targetFontPx > 0 ? cssPixels / targetFontPx : null,
    };
  }

  function drawRuler(annotation) {
    const start = pixel(annotationStart(annotation));
    const end = pixel(annotationEnd(annotation));
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const distance = Math.hypot(dx, dy);
    if (distance < 1) return;
    const unitX = dx / distance;
    const unitY = dy / distance;
    const normalX = -unitY;
    const normalY = unitX;
    context.lineWidth = 1.5;
    context.beginPath();
    context.moveTo(start.x, start.y);
    context.lineTo(end.x, end.y);
    const head = 12;
    context.moveTo(end.x, end.y);
    context.lineTo(end.x - head * Math.cos(Math.atan2(dy, dx) - Math.PI / 6), end.y - head * Math.sin(Math.atan2(dy, dx) - Math.PI / 6));
    context.moveTo(end.x, end.y);
    context.lineTo(end.x - head * Math.cos(Math.atan2(dy, dx) + Math.PI / 6), end.y - head * Math.sin(Math.atan2(dy, dx) + Math.PI / 6));
    const spacing = rulerTickSpacing(distance);
    for (let index = 1; index * spacing < distance; index += 1) {
      const offset = index * spacing;
      const tick = index % 5 === 0 ? 6 : 3;
      const x = start.x + unitX * offset;
      const y = start.y + unitY * offset;
      context.moveTo(x - normalX * tick, y - normalY * tick);
      context.lineTo(x + normalX * tick, y + normalY * tick);
    }
    context.stroke();

    const { displayReadout, x, y, width, height } = rulerLabelLayout(annotation);
    context.globalAlpha = 1;
    context.setLineDash([]);
    context.font = "600 14px system-ui, sans-serif";
    context.fillStyle = "rgba(17,17,19,.94)";
    context.fillRect(x, y, width, height);
    context.fillStyle = "#fafafa";
    context.textBaseline = "middle";
    context.fillText(displayReadout, x + 8, y + height / 2, width - 16);
  }

  function rulerTickSpacing(distance) {
    const minimum = Math.max(16, distance / 40);
    const magnitude = 10 ** Math.floor(Math.log10(minimum));
    return [1, 2, 5, 10].map((step) => step * magnitude).find((step) => step >= minimum);
  }

  function rulerLabelLayout(annotation) {
    const start = pixel(annotationStart(annotation));
    const end = pixel(annotationEnd(annotation));
    const measurement = measurementForAnnotation(annotation);
    const readout = `${measurement.cssPixels.toFixed(1)} px · ${measurement.rem.toFixed(2)} rem${measurement.em === null ? " · em n/a" : ` · ${measurement.em.toFixed(2)} em`}`;
    context.save();
    context.font = "600 14px system-ui, sans-serif";
    let width = Math.min(window.innerWidth - 8, context.measureText(readout).width + 16);
    context.restore();
    const distance = Math.max(1, measurement.cssPixels);
    const height = 28;
    let x = clamp(end.x - (end.y - start.y) / distance * 18, 4, Math.max(4, window.innerWidth - width - 4));
    const y = clamp(end.y + (end.x - start.x) / distance * 18, 4, Math.max(4, window.innerHeight - height - 4));
    let displayReadout = readout;
    const chrome = toolbar.getBoundingClientRect();
    if (x < chrome.right && x + width > chrome.left && y < chrome.bottom && y + height > chrome.top) {
      const leftSpace = Math.max(0, chrome.left - 12);
      const rightSpace = Math.max(0, window.innerWidth - chrome.right - 12);
      const available = Math.max(leftSpace, rightSpace);
      if (available < width) { width = Math.max(32, available); displayReadout = `${measurement.cssPixels.toFixed(1)} px`; }
      x = leftSpace >= rightSpace ? Math.max(4, chrome.left - width - 8) : chrome.right + 8;
    }
    return { readout, displayReadout, width, height, x, y };
  }

  function selectedAnnotations() {
    return state.annotations.filter(item => selectedAnnotationIds.has(item.id));
  }

  function selectAnnotation(annotation, { additive = false, toggle = false } = {}) {
    if (!additive && !toggle) selectedAnnotationIds.clear();
    if (annotation) {
      if (toggle && selectedAnnotationIds.has(annotation.id)) selectedAnnotationIds.delete(annotation.id);
      else selectedAnnotationIds.add(annotation.id);
    }
    const moveHint = state.tool === "select" ? "Drag to move" : "Shift-drag to move";
    if (annotation) {
      canvas.tabIndex = -1;
      canvas.setAttribute("aria-label", `${selectedAnnotationIds.size} annotations selected. ${moveHint}. Use handles to resize; Delete or Backspace to remove.`);
      canvas.focus({ preventScroll: true });
    }
    render();
    if (annotation) showToast(`${selectedAnnotationIds.size} selected. ${moveHint}; handles resize; Ctrl+Z undoes.`);
  }

  function annotationTransform(event, options = {}) {
    const originals = selectedAnnotations();
    return { type: "annotation-move", originals, movedItems: originals, startClientX: event.clientX, startClientY: event.clientY, changed: false, dragged: false, ...options };
  }

  function mapAnnotationGeometry(original, transform) {
    const moved = { ...original };
    for (const key of ["start", "end", "anchor"]) if (original[key]) moved[key] = transform(original[key]);
    if (original.points) moved.points = original.points.map(transform);
    if (Number.isFinite(original.x) && Number.isFinite(original.y)) { const p = transform({x:original.x,y:original.y}); moved.x=p.x; moved.y=p.y; }
    if (Number.isFinite(original.x2) && Number.isFinite(original.y2)) { const p = transform({x:original.x2,y:original.y2}); moved.x2=p.x; moved.y2=p.y; }
    return moved;
  }

  function updateAnnotationMove(draft, event) {
    if (draft.resizeHandle) { updateAnnotationResize(draft, event); return; }
    if (!draft.dragged && Math.hypot(event.clientX - draft.startClientX, event.clientY - draft.startClientY) < SELECT_DRAG_THRESHOLD_PX) return;
    draft.dragged = true;
    const box = selectionBounds(draft.originals);
    const dx = clamp(event.clientX - draft.startClientX, -box.left, Math.max(-box.left, innerWidth - box.right)) / innerWidth;
    const dy = clamp(event.clientY - draft.startClientY, -box.top, Math.max(-box.top, innerHeight - box.bottom)) / innerHeight;
    const translate = p => ({ ...p, x: p.x + dx, y: p.y + dy });
    draft.movedItems = draft.originals.map(original => mapAnnotationGeometry(original, translate));
    draft.changed = dx !== 0 || dy !== 0;
    canvas.style.cursor = "grabbing";
  }

  function updateAnnotationResize(draft, event) {
    const dx = event.clientX - draft.startClientX, dy = event.clientY - draft.startClientY;
    if (!draft.dragged && Math.hypot(dx, dy) < 2) return;
    draft.dragged = true;
    const original = draft.originals[0], handle = draft.resizeHandle;
    const moved = { ...original };
    if (draft.originals.length === 1 && (handle === "start" || handle === "end")) {
      const source = handle === "start" ? annotationStart(original) : annotationEnd(original);
      const point = { x: clamp(source.x + dx / innerWidth), y: clamp(source.y + dy / innerHeight) };
      const other = handle === "start" ? annotationEnd(original) : annotationStart(original);
      if (pixelDistance(point, other) < 4) return;
      moved[handle] = point;
      if (handle === "start") { moved.x = point.x; moved.y = point.y; }
      else { moved.x2 = point.x; moved.y2 = point.y; }
      draft.movedItems = [moved];
    } else {
      const box = selectionBounds(draft.originals), west = handle.includes("w"), north = handle.includes("n");
      const anchorX = west ? box.right : box.left, anchorY = north ? box.bottom : box.top;
      const oldWidth = Math.max(1, box.right - box.left), oldHeight = Math.max(1, box.bottom - box.top);
      const roomX = Math.max(1, west ? anchorX : innerWidth - anchorX), roomY = Math.max(1, north ? anchorY : innerHeight - anchorY);
      let width = clamp(oldWidth + (west ? -dx : dx), Math.min(12, roomX), roomX);
      let height = clamp(oldHeight + (north ? -dy : dy), Math.min(12, roomY), roomY);
      if (draft.originals.length > 1 || ["text", "circle"].includes(original.type)) {
        const fonts = draft.originals.filter(item => item.type === "text").map(item => clamp(item.fontSize ?? 15, 8, 72));
        const maxScale = Math.min(roomX / oldWidth, roomY / oldHeight, ...fonts.map(size => 72 / size));
        const minScale = Math.min(maxScale, Math.max(fonts.length ? 0 : 12 / Math.min(oldWidth, oldHeight), ...fonts.map(size => 8 / size)));
        const scale = clamp((width * oldWidth + height * oldHeight) / (oldWidth ** 2 + oldHeight ** 2), minScale, maxScale);
        width = oldWidth * scale; height = oldHeight * scale;
      }
      const sx = width / oldWidth, sy = height / oldHeight;
      const transform = point => ({ ...point, x: clamp((anchorX + (point.x * innerWidth - anchorX) * sx) / innerWidth), y: clamp((anchorY + (point.y * innerHeight - anchorY) * sy) / innerHeight) });
      draft.movedItems = draft.originals.map(item => {
        const result = mapAnnotationGeometry(item, transform);
        if (item.type === "text") result.fontSize = clamp(item.fontSize ?? 15, 8, 72) * sx;
        if (item.cornerRadius) result.cornerRadius = item.cornerRadius * Math.min(sx, sy);
        return result;
      });
    }
    draft.changed = JSON.stringify(draft.movedItems) !== JSON.stringify(draft.originals);
    canvas.style.cursor = "grabbing";
  }

  function saveAnnotationTransform(draft) {
    if (!draft.changed) return;
    addHistory();
    const moved = new Map(draft.movedItems.map((item, index) =>
      [item.id, anchors.attach(item, draft.originals[index], draft.resizeHandle)]));
    state.annotations = state.annotations.map(annotation => moved.get(annotation.id) || annotation);
    state.sequence += 1; schedulePublish();
  }

  function deleteSelectedAnnotation() {
    clearSelectionHover();
    if (!selectedAnnotations().length) return;
    addHistory();
    state.annotations = state.annotations.filter((item) => !selectedAnnotationIds.has(item.id));
    selectedAnnotationIds.clear();
    state.sequence += 1;
    render();
    schedulePublish();
  }

  function renderRulerControls() {
    const moved = new Map((state.draft?.type === "annotation-move" ? state.draft.movedItems : []).map(item => [item.id, item]));
    const rulers = state.annotations.filter((item) => item.type === "ruler").map(item => moved.get(item.id) || item);
    const present = new Set(state.annotations.map(item => item.id));
    for (const id of selectedAnnotationIds) if (!present.has(id)) selectedAnnotationIds.delete(id);
    rulerLabels.hidden = !state.enabled || !["select", "ruler"].includes(state.tool);
    const ids = new Set(rulers.map((item) => item.id));
    for (const button of Array.from(rulerLabels.children)) if (!ids.has(button.dataset.rulerId)) button.remove();
    for (const ruler of rulers) {
      let button = Array.from(rulerLabels.children).find((item) => item.dataset.rulerId === ruler.id);
      if (!button) {
        button = document.createElement("button");
        button.type = "button";
        button.className = "vb-ruler-label";
        button.dataset.rulerId = ruler.id;
        button.addEventListener("click", event => selectAnnotation(ruler, { toggle: event.shiftKey }));
        rulerLabels.append(button);
      }
      const box = rulerLabelLayout(ruler);
      button.style.cssText = `left:${box.x}px;top:${box.y}px;width:${box.width}px;height:${box.height}px`;
      button.setAttribute("aria-label", `Select ruler: ${box.readout}`);
      button.setAttribute("aria-pressed", String(selectedAnnotationIds.has(ruler.id)));
      button.title = `${box.readout}. Select to delete this ruler.`;
    }
  }

  function annotationBounds(selected) {
    const points = Array.isArray(selected.points) && selected.points.length
      ? selected.points.map(pixel) : [pixel(annotationStart(selected)), pixel(annotationEnd(selected))];
    let left = Math.min(...points.map(point => point.x)), right = Math.max(...points.map(point => point.x));
    let top = Math.min(...points.map(point => point.y)), bottom = Math.max(...points.map(point => point.y));
    if (selected.type === "text") {
      const fontSize = clamp(selected.fontSize ?? 15, 8, 72);
      context.save(); context.font = `700 ${fontSize}px Inter, system-ui, sans-serif`;
      right = left + context.measureText(redact(selected.text, 300)).width; bottom = top + fontSize; context.restore();
    }
    return { left, right, top, bottom };
  }

  function renderSelectedAnnotation() {
    const selected = state.draft?.type === "annotation-move" ? state.draft.movedItems : selectedAnnotations().filter(item => anchors.visible(item));
    resizeHandles.hidden = !state.enabled || !selected.length;
    resizeHandles.dataset.selectionCount = String(selected.length);
    resizeHandles.setAttribute("aria-label", `Resize ${selected.length} selected annotations`);
    canvas.setAttribute("aria-label", `${selected.length} annotations selected. ${state.tool === "select" ? "Drag" : "Shift-drag"} to move; handles resize; Delete removes.`);
    if (!selected.length) return;
    const { left, right, top, bottom } = selectionBounds(selected);
    const padding = Math.max(6, ...selected.map(item => Number(item.width || 3) / 2 + 3));
    strokeSelectionOutline(left-padding,top-padding,Math.max(1,right-left)+padding*2,Math.max(1,bottom-top)+padding*2);
    const endpoints = selected.length === 1 && ["arrow", "ruler", "laser"].includes(selected[0].type);
    const positions = endpoints ? { start: pixel(annotationStart(selected[0])), end: pixel(annotationEnd(selected[0])) } : {
      nw: {x:left-padding,y:top-padding}, ne: {x:right+padding,y:top-padding}, sw: {x:left-padding,y:bottom+padding}, se: {x:right+padding,y:bottom+padding},
    };
    const inset = matchMedia("(pointer:coarse)").matches ? 22 : 12;
    for (const button of resizeHandles.children) {
      const point = positions[button.dataset.resizeHandle]; button.hidden = !point;
      if (point) { button.style.left = `${clamp(point.x,inset,innerWidth-inset)}px`; button.style.top = `${clamp(point.y,inset,innerHeight-inset)}px`; }
    }
  }

  function selectionBounds(annotations) {
    const boxes = annotations.map(annotationBounds);
    return { left: Math.min(...boxes.map(box => box.left)), right: Math.max(...boxes.map(box => box.right)), top: Math.min(...boxes.map(box => box.top)), bottom: Math.max(...boxes.map(box => box.bottom)) };
  }

  function drawAnnotation(annotation) {
    if (!annotation || !anchors.visible(annotation)) return;
    context.save();
    applyStroke(annotation);
    if (annotation.type === "pen" || annotation.type === "highlighter" || annotation.type === "laser") {
      const points = annotation.points || [];
      if (points.length) {
        context.beginPath();
        context.moveTo(points[0].x * innerWidth, points[0].y * innerHeight);
        for (let i = 1; i < points.length; i++) context.lineTo(points[i].x * innerWidth, points[i].y * innerHeight);
        if (points.length === 1) context.lineTo(points[0].x * innerWidth + .01, points[0].y * innerHeight);
        context.stroke();
      } else if (annotation.type === "laser") {
        const start = pixel(annotationStart(annotation));
        const end = pixel(annotationEnd(annotation));
        context.beginPath();
        context.moveTo(start.x, start.y);
        context.lineTo(end.x, end.y);
        context.stroke();
      }
    } else if (annotation.type === "ruler") {
      drawRuler(annotation);
    } else if (annotation.type === "arrow") {
      const start = pixel(annotationStart(annotation));
      const end = pixel(annotationEnd(annotation));
      const angle = Math.atan2(end.y - start.y, end.x - start.x);
      const head = 13;
      context.beginPath();
      context.moveTo(start.x, start.y);
      context.lineTo(end.x, end.y);
      context.moveTo(end.x, end.y);
      context.lineTo(end.x - head * Math.cos(angle - Math.PI / 6), end.y - head * Math.sin(angle - Math.PI / 6));
      context.moveTo(end.x, end.y);
      context.lineTo(end.x - head * Math.cos(angle + Math.PI / 6), end.y - head * Math.sin(angle + Math.PI / 6));
      context.stroke();
    } else if (["rectangle", "ellipse", "circle"].includes(annotation.type)) {
      const start = pixel(annotationStart(annotation));
      const end = pixel(annotationEnd(annotation));
      const left = Math.min(start.x, end.x);
      const top = Math.min(start.y, end.y);
      const width = Math.abs(end.x - start.x);
      const height = Math.abs(end.y - start.y);
      context.beginPath();
      if (annotation.type === "rectangle") {
        if (annotation.cornerRadius) context.roundRect(left, top, width, height, Math.min(annotation.cornerRadius, width / 2, height / 2));
        else context.rect(left, top, width, height);
      } else if (annotation.type === "circle") {
        const diameter = Math.max(2, Math.min(width, height));
        context.ellipse(left + width / 2, top + height / 2, diameter / 2, diameter / 2, 0, 0, Math.PI * 2);
      } else {
        context.ellipse(left + width / 2, top + height / 2, Math.max(1, width / 2), Math.max(1, height / 2), 0, 0, Math.PI * 2);
      }
      context.stroke();
    } else if (annotation.type === "text") {
      const anchor = pixel(annotationStart(annotation));
      context.globalAlpha = 1;
      context.setLineDash([]);
      const fontSize = clamp(annotation.fontSize ?? 15, 8, 72);
      context.font = `700 ${fontSize}px Inter, system-ui, sans-serif`;
      context.textBaseline = "top";
      const text = redact(annotation.text, 300);
      const metrics = context.measureText(text);
      context.fillStyle = "rgba(17,17,19,.92)";
      context.fillRect(anchor.x - 5, anchor.y - 4, metrics.width + 10, fontSize + 9);
      context.fillStyle = annotation.color || "#a78bfa";
      context.fillText(text, anchor.x, anchor.y);
    }
    context.restore();
  }

  function strokeSelectionOutline(left, top, width, height, context = outlineContext) {
    if (context === outlineContext) {
      if (outlineLayer.width !== canvas.width || outlineLayer.height !== canvas.height) {
        outlineLayer.width = canvas.width;
        outlineLayer.height = canvas.height;
        const ratio = Math.min(2, devicePixelRatio || 1);
        context.setTransform(ratio, 0, 0, ratio, 0, 0);
      }
      outlines.push([left, top, width, height]);
    }
    paintOutline(context, left, top, width, height);
  }

  function repaintOutlines(animate) {
    for (const [x, y, w, h] of outlines) {
      outlineContext.clearRect(x-3, y-3, w+6, 6);
      outlineContext.clearRect(x-3, y+h-3, w+6, 6);
      outlineContext.clearRect(x-3, y-3, 6, h+6);
      outlineContext.clearRect(x+w-3, y-3, 6, h+6);
    }
    if (animate) {
      for (const rect of outlines) paintOutline(outlineContext, ...rect);
    } else outlines.length = 0;
  }

  function paintOutline(context, left, top, width, height) {
    context.save();
    context.strokeStyle = SELECTION_COLOR;
    context.lineWidth = 2;
    context.setLineDash([6, 4]);
    context.lineDashOffset = reducedMotionQuery?.matches ? 0 : selectionDashOffset;
    context.strokeRect(left, top, width, height);
    context.restore();
  }

  function renderTarget(target) {
    const rect = target?.rect;
    if (!rect) return;
    strokeSelectionOutline(rect.x*innerWidth,rect.y*innerHeight,rect.width*innerWidth,rect.height*innerHeight);
  }

  function renderSelectionArea(areaSelection) {
    const rect = areaSelection?.rect;
    if (!rect) return;
    const left = rect.x * window.innerWidth;
    const top = rect.y * window.innerHeight;
    const width = rect.width * window.innerWidth;
    const height = rect.height * window.innerHeight;
    strokeSelectionOutline(left, top, width, height);
  }

  function selectionDraftArea(draft) {
    if (!draft?.start || !draft?.end) return null;
    const x = Math.min(draft.start.x, draft.end.x);
    const y = Math.min(draft.start.y, draft.end.y);
    return {
      rect: {
        x,
        y,
        width: Math.max(0.001, Math.abs(draft.end.x - draft.start.x)),
        height: Math.max(0.001, Math.abs(draft.end.y - draft.start.y)),
      },
      candidates: [],
    };
  }

  function renderAssistantOverlays() {
    assistantOverlayLayer.replaceChildren();
    for (const overlay of state.assistantOverlays.slice(-MAX_ASSISTANT_OVERLAYS)) {
      const frame = document.createElement("div");
      frame.className = "vb-assistant-overlay";
      frame.style.left = `${overlay.x * 100}%`;
      frame.style.top = `${overlay.y * 100}%`;
      frame.style.width = `${overlay.width * 100}%`;
      frame.style.height = `${overlay.height * 100}%`;
      frame.style.opacity = String(overlay.opacity);

      const image = document.createElement("img");
      image.src = overlay.dataUrl;
      image.alt = "";
      image.draggable = false;
      image.decoding = "async";
      image.style.objectFit = overlay.fit;
      frame.append(image);

      if (overlay.label) {
        const label = document.createElement("span");
        label.className = "vb-assistant-overlay-label";
        label.textContent = overlay.label;
        frame.append(label);
      }
      assistantOverlayLayer.append(frame);
    }
  }

  function cancelProposalExpiry() {
    clearTimeout(proposalExpiryTimer);
    proposalExpiryTimer = null;
  }

  function clearActiveProposal() {
    cancelProposalExpiry();
    state.activeProposal = null;
    proposalFrame.hidden = true;
    proposalDrag = null;
    updateFeedbackPanel();
  }

  function scheduleProposalExpiry() {
    cancelProposalExpiry();
    const expiresAt = Date.parse(state.activeProposal?.expiresAt || "");
    if (!Number.isFinite(expiresAt)) return;
    proposalExpiryTimer = setTimeout(() => {
      proposalExpiryTimer = null;
      if (Date.parse(state.activeProposal?.expiresAt || "") <= Date.now()) {
        clearActiveProposal();
        showToast("The visual proposal expired.");
      }
    }, Math.max(1, expiresAt - Date.now()));
  }

  function renderProposal() {
    const proposal = state.activeProposal;
    if (!proposal) {
      proposalFrame.hidden = true;
      updateFeedbackPanel();
      return;
    }
    proposalFrame.hidden = false;
    proposalFrame.style.setProperty("--proposal-color", proposal.color);
    proposalFrame.style.left = `${proposal.x * 100}%`;
    proposalFrame.style.top = `${proposal.y * 100}%`;
    proposalFrame.style.width = `${proposal.width * 100}%`;
    proposalFrame.style.height = `${proposal.height * 100}%`;
    const labelInput = proposalFrame.querySelector(".vb-proposal-label");
    if (shadow.activeElement !== labelInput) labelInput.value = proposal.label;
    updateFeedbackPanel();
  }

  function createProposalResponse(status) {
    const proposal = state.activeProposal;
    if (!proposal) return null;
    return {
      responseId: id("proposal-response"),
      proposalId: proposal.id,
      status,
      bounds: {
        x: proposal.x,
        y: proposal.y,
        width: proposal.width,
        height: proposal.height,
      },
      label: redact(proposal.label, 120),
      color: proposal.color,
    };
  }

  function publishProposalAdjustment() {
    const response = createProposalResponse("adjusted");
    if (!response) return;
    state.proposalResponse = response;
    state.sequence += 1;
    renderProposal();
    void publishState(true);
  }

  function beginProposalDrag(event, mode) {
    if (!state.activeProposal || event.button !== 0) return;
    proposalDrag = {
      mode,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      initial: { ...state.activeProposal },
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
    event.stopPropagation();
  }

  function moveProposalDrag(event) {
    if (!proposalDrag || proposalDrag.pointerId !== event.pointerId || !state.activeProposal) return;
    const dx = (event.clientX - proposalDrag.startX) / Math.max(1, window.innerWidth);
    const dy = (event.clientY - proposalDrag.startY) / Math.max(1, window.innerHeight);
    if (proposalDrag.mode === "move") {
      state.activeProposal.x = clamp(
        proposalDrag.initial.x + dx,
        0,
        Math.max(0, 1 - state.activeProposal.width),
      );
      state.activeProposal.y = clamp(
        proposalDrag.initial.y + dy,
        0,
        Math.max(0, 1 - state.activeProposal.height),
      );
    } else {
      state.activeProposal.width = clamp(proposalDrag.initial.width + dx, 0.05, 1 - state.activeProposal.x);
      state.activeProposal.height = clamp(proposalDrag.initial.height + dy, 0.05, 1 - state.activeProposal.y);
    }
    renderProposal();
    event.preventDefault();
  }

  function endProposalDrag(event) {
    if (!proposalDrag || proposalDrag.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    proposalDrag = null;
    publishProposalAdjustment();
  }

  function cancelAssistantOverlayExpiry() {
    clearTimeout(assistantOverlayExpiryTimer);
    assistantOverlayExpiryTimer = null;
  }

  function scheduleAssistantOverlayExpiry() {
    cancelAssistantOverlayExpiry();
    const nextExpiry = Math.min(
      ...state.assistantOverlays
        .map((overlay) => Date.parse(overlay.expiresAt || ""))
        .filter(Number.isFinite),
    );
    if (!Number.isFinite(nextExpiry)) return;
    assistantOverlayExpiryTimer = setTimeout(() => {
      assistantOverlayExpiryTimer = null;
      const now = Date.now();
      const overlays = state.assistantOverlays.filter(
        (overlay) => Date.parse(overlay.expiresAt || "") > now,
      );
      if (overlays.length !== state.assistantOverlays.length) {
        state.assistantOverlays = overlays;
        renderAssistantOverlays();
      }
      scheduleAssistantOverlayExpiry();
    }, Math.max(1, nextExpiry - Date.now()));
  }

  // Flex/grid reflow and CSS transforms can move an endpoint without a scroll
  // or resize event. Only watch while arrows exist and skip active gestures.
  function trackArrowLayout() {
    arrowFrame = null;
    if (!state.enabled || !state.annotations.some(item => item.type === "arrow")) return;
    arrowFrame = requestAnimationFrame(trackArrowLayout);
    if (drawingPointerId !== null || scrollFrame !== null || host.hasAttribute("data-vibink-snapshot")) return;
    const projected = anchors.project(state.annotations, { arrowsOnly: true });
    if (projected === state.annotations) return;
    state.annotations = projected;
    state.sequence += 1;
    render();
    schedulePublish();
  }

  function render() {
    if (state.enabled && arrowFrame === null && state.annotations.some(item => item.type === "arrow")) {
      arrowFrame = requestAnimationFrame(trackArrowLayout);
    }
    if (liveDirty) {
      liveContext.clearRect(...liveDirty);
      liveDirty = false;
    }
    if (!state.enabled && liveInk.width > 1) liveInk.width = liveInk.height = 1;
    if (heldSnapshot && heldSnapshot.area !== state.areaSelection) discardSnapshot();
    const startedAt = performance.now();
    repaintOutlines(false);
    if (!state.enabled && outlineLayer.width > 1) outlineLayer.width = outlineLayer.height = 1;
    context.clearRect(0, 0, window.innerWidth, window.innerHeight);
    const movingItems = state.draft?.type === "annotation-move" ? state.draft.originals : null;
    const movingIds = new Set(movingItems?.map(item => item.id));
    inkCache.paint(context, [state.annotations, state.assistantAnnotations, state.previewView, movingItems],
      window.innerWidth, window.innerHeight, Math.min(2, window.devicePixelRatio || 1), (target) => {
        const visibleContext = context;
        context = target;
        try {
          state.annotations.forEach(annotation => { if (!movingIds.has(annotation.id)) drawAnnotation(annotation); });
          if (state.previewView !== "original") {
            state.assistantAnnotations.forEach((annotation) => drawAnnotation({ ...annotation, source: "assistant" }));
          }
        } finally { context = visibleContext; }
      });
    // Keep committed visible ink in screenshots, without selection outlines,
    // handles, hover targets or an unfinished drawing gesture.
    if (host.hasAttribute("data-vibink-snapshot")) return;
    if (state.draft?.type === "annotation-move") {
      state.draft.movedItems.forEach(drawAnnotation);
    } else if (state.draft?.type === "selection" && state.draft.dragging) {
      renderSelectionArea(selectionDraftArea(state.draft));
    } else if (state.draft?.points) {
      paintStroke();
    } else if (state.draft && state.draft.type !== "eraser") {
      drawAnnotation(state.draft);
    }
    renderTarget(state.selectedTarget);
    renderSelectionArea(state.areaSelection);
    positionAreaActions();
    captureControls.refresh();
    renderRulerControls();
    renderSelectedAnnotation();
    localMetrics.record("renderMs", performance.now() - startedAt);
  }

  function serializableAnnotation(annotation) {
    const clean = {
      id: redact(annotation.id, 80),
      type: redact(annotation.type, 20),
      color: /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(annotation.color || "")
        ? annotation.color
        : "#a78bfa",
    };
    if (annotation.points) clean.points = downsample(annotation.points).map((point) => ({ x: clamp(point.x), y: clamp(point.y) }));
    const start = annotationStart(annotation);
    const end = annotationEnd(annotation);
    clean.x = clamp(start.x);
    clean.y = clamp(start.y);
    clean.x2 = clamp(end.x);
    clean.y2 = clamp(end.y);
    clean.width = clamp(annotation.width ?? 3, 1, 32);
    clean.opacity = clamp(annotation.opacity ?? 1, 0.05, 1);
    if (annotation.text) clean.text = redact(annotation.text, 300);
    if (annotation.type === "text") clean.fontSize = clamp(annotation.fontSize ?? 15, 8, 72);
    if (annotation.type === "rectangle" && annotation.cornerRadius) clean.cornerRadius = clamp(annotation.cornerRadius, 0, 64);
    if (annotation.type === "ruler") clean.measurement = measurementForAnnotation(annotation);
    return clean;
  }

  function addHistory() {
    lineStartId = null;
    // Commits and transforms replace arrays and objects. Share immutable snapshots.
    state.history.push(state.annotations);
    if (state.history.length > 30) state.history.shift();
    state.redo = [];
  }

  function commit(annotation) {
    let replaceDot = false;
    let continueLine = false;
    if (isInkTool(annotation.type)) {
      const { points, straight } = annotation;
      const tap = points.every(point => pixelDistance(points[0], point) <= INK_CLICK_SLOP_PX);
      if (straight) delete annotation.straight;
      if (straight && tap) {
        const prior = state.annotations[state.annotations.length - 1];
        if (!lineStartId || prior?.id !== lineStartId || prior.type !== annotation.type || !anchors.visible(prior)) {
          render();
          return;
        }
        // A click followed by Shift-click is one line, including for Undo.
        // Subsequent Shift-clicks add individually undoable segments.
        replaceDot = prior.points.length === 1;
        annotation.points = [prior.points[prior.points.length - 1], points[0]];
      } else if (tap) {
        annotation.points = [points[0]];
      }
      continueLine = tap;
    }
    const next = annotation?.points && isInkTool(annotation.type)
      ? { ...annotation, points: smoothStrokePoints(annotation.points) }
      : annotation;
    if (replaceDot) state.annotations = state.annotations.slice(0, -1);
    else addHistory();
    state.annotations = [...state.annotations, anchors.attach(next)].slice(-MAX_ANNOTATIONS);
    lineStartId = continueLine ? next.id : null;
    state.sequence += 1;
    render();
    schedulePublish();
  }

  function undo() {
    lineStartId = null;
    clearSelectionHover();
    if (!state.history.length) return;
    state.redo.push(state.annotations);
    if (state.redo.length > 30) state.redo.shift();
    state.annotations = anchors.project(state.history.pop());
    state.sequence += 1;
    render();
    schedulePublish();
  }

  function redo() {
    lineStartId = null;
    clearSelectionHover();
    if (!state.redo.length) return;
    state.history.push(state.annotations);
    if (state.history.length > 30) state.history.shift();
    state.annotations = anchors.project(state.redo.pop());
    state.sequence += 1;
    render();
    schedulePublish();
  }

  function clearAnnotations() {
    clearSelectionHover();
    if (!state.annotations.length) return;
    addHistory();
    state.annotations = [];
    selectedAnnotationIds.clear();
    state.sequence += 1;
    render();
    schedulePublish();
    showToast("Annotations cleared. Undo restores them.");
  }

  function clearUserTaskContext() {
    selectionTracker.clear();
    if (drawingPointerId !== null && canvas.hasPointerCapture(drawingPointerId)) {
      canvas.releasePointerCapture(drawingPointerId);
    }
    drawingPointerId = null;
    stylusDrawing = false;
    forceRestoreTemporaryPenModes();
    cancelCssDraft();
    state.annotations = [];
    state.history = [];
    state.redo = [];
    state.draft = null;
    state.selectedElement = null;
    state.selectedTarget = null;
    state.areaSelection = null;
    textAnchor = null;
    textEditor.value = "";
    textEditor.hidden = true;
    render();
  }

  function acknowledgeCompletion(status) {
    const request = state.activeCompletionRequest;
    if (!request) return;
    if (status === "approved") clearUserTaskContext();
    state.completionAck = {
      requestId: request.id,
      status,
      basedOnSequence: request.basedOnSequence,
      resultingSequence: state.sequence + 1,
    };
    lastAppliedCompletionId = request.id;
    state.activeCompletionRequest = null;
    state.sequence += 1;
    updateFeedbackPanel();
    void publishState(true);
    if (status === "approved") {
      showToast("Looks good confirmed. Your selection and marks were cleared; pairing stays active.");
    } else if (status === "needs_tweaks") {
      showToast("Context kept for the requested tweaks.");
    }
  }

  function describeAreaCandidate(element) {
    return describeElement(element);
  }

  function likelyTargetsInArea(rect) {
    const left = rect.x * window.innerWidth;
    const top = rect.y * window.innerHeight;
    const right = (rect.x + rect.width) * window.innerWidth;
    const bottom = (rect.y + rect.height) * window.innerHeight;
    const candidates = new Set();
    const addCandidate = (element) => {
      if (!(element instanceof Element) || element === host || element.closest?.("[data-vibink]")) return;
      if (["HTML", "BODY", "HEAD", "SCRIPT", "STYLE", "LINK", "META"].includes(element.tagName)) return;
      const candidateRect = element.getBoundingClientRect();
      if (
        candidateRect.width < 2
        || candidateRect.height < 2
        || candidateRect.right < left
        || candidateRect.left > right
        || candidateRect.bottom < top
        || candidateRect.top > bottom
      ) return;
      candidates.add(element);
    };
    const columns = 5;
    const rows = 5;
    for (let column = 0; column < columns; column += 1) {
      for (let row = 0; row < rows; row += 1) {
        const x = left + ((column + 0.5) / columns) * Math.max(1, right - left);
        const y = top + ((row + 0.5) / rows) * Math.max(1, bottom - top);
        for (const element of [deepestElementFromPoint(x, y)].filter(Boolean)) {
          addCandidate(element);
          addCandidate(parentOf(element));
        }
      }
    }
    return [...candidates]
      .sort((leftElement, rightElement) => {
        const leftRect = leftElement.getBoundingClientRect();
        const rightRect = rightElement.getBoundingClientRect();
        return (leftRect.width * leftRect.height) - (rightRect.width * rightRect.height);
      })
      .map(describeAreaCandidate)
      .filter(Boolean)
      .slice(0, MAX_AREA_TARGETS);
  }

  function chooseTarget(clientX, clientY) {
    copyPreview?.reset();
    cancelCssDraft();
    const candidate = deepestElementFromPoint(clientX, clientY);
    const selectedArea = state.areaSelection?.rect;
    const clickedInsideSelectedArea = selectedArea
      && clientX >= selectedArea.x * window.innerWidth
      && clientX <= (selectedArea.x + selectedArea.width) * window.innerWidth
      && clientY >= selectedArea.y * window.innerHeight
      && clientY <= (selectedArea.y + selectedArea.height) * window.innerHeight;
    if (candidate === state.selectedElement || clickedInsideSelectedArea || (!candidate && (state.selectedTarget || state.areaSelection))) {
      state.selectedElement = null;
      selectionTracker.clear();
      state.selectedTarget = null;
      state.areaSelection = null;
      state.sequence += 1;
      render();
      showToast("Selection cleared. Your annotations are unchanged.");
      void publishState(true);
      return;
    }
    state.selectedElement = candidate || null;
    selectionTracker.select(state.selectedElement);
    state.selectedTarget = describeElement(candidate);
    state.areaSelection = null;
    state.sequence += 1;
    render();
    if (state.selectedTarget) {
      const localText = candidate?.matches("input,textarea,select")
        ? ""
        : redact(candidate?.textContent || "", 80);
      const label = state.selectedTarget.ariaLabel || localText || state.selectedTarget.tagName;
      showToast("Selected: " + label);
    } else {
      showToast("No page element selected.");
    }
    void publishState(true);
  }

  function chooseArea(start, end) {
    copyPreview?.reset();
    selectionTracker.clear();
    cancelCssDraft();
    const rect = {
      x: Math.min(start.x, end.x),
      y: Math.min(start.y, end.y),
      width: Math.max(0.001, Math.abs(end.x - start.x)),
      height: Math.max(0.001, Math.abs(end.y - start.y)),
    };
    const prior = state.areaSelection?.rect;
    const sameArea = prior && ["x", "y", "width", "height"]
      .every((key) => Math.abs(prior[key] - rect[key]) <= 0.015);
    if (sameArea) {
      state.selectedElement = null;
      state.selectedTarget = null;
      state.areaSelection = null;
      state.sequence += 1;
      render();
      showToast("Area selection cleared. Your annotations are unchanged.");
      void publishState(true);
      return;
    }
    state.selectedElement = null;
    state.selectedTarget = null;
    state.areaSelection = {
      rect,
      candidates: likelyTargetsInArea(rect),
    };
    state.sequence += 1;
    render();
    showToast(`Area selected: ${state.areaSelection.candidates.length} likely component${state.areaSelection.candidates.length === 1 ? "" : "s"}.`);
    void publishState(true);
  }

  function openTextEditor(point) {
    textAnchor = point;
    textEditor.value = "";
    textEditor.style.left = Math.min(window.innerWidth - 205, Math.max(8, point.x * window.innerWidth)) + "px";
    textEditor.style.top = Math.min(window.innerHeight - 48, Math.max(8, point.y * window.innerHeight)) + "px";
    textEditor.hidden = false;
    textEditor.focus();
  }

  function closeTextEditor(commitText = false) {
    const anchor = textAnchor;
    const text = textEditor.value.trim();
    // Hiding a focused editor fires blur. Clear its pending value first so
    // Enter and that blur cannot commit the same note twice.
    textAnchor = null;
    textEditor.hidden = true;
    if (commitText && anchor && text) {
      commit({
        id: id("text"),
        type: "text",
        anchor,
        text: redact(text, 300),
        color: colorForTool("text"),
      });
    }
  }

  const CSS_STYLE_PROPERTIES = [
    "padding",
    "margin",
    "border-radius",
    "border-width",
    "border-style",
    "border-color",
    "gap",
  ];

  function numericCssValue(value, minimum, maximum) {
    const number = Number.parseFloat(String(value || "0"));
    return clamp(Number.isFinite(number) ? number : 0, minimum, maximum);
  }

  function captureInlineCss(element) {
    return Object.fromEntries(CSS_STYLE_PROPERTIES.map((property) => [property, {
      value: element.style.getPropertyValue(property),
      priority: element.style.getPropertyPriority(property),
    }]));
  }

  function restoreInlineCss(element, original, lastWritten = null) {
    if (!(element instanceof Element) || !original) return;
    for (const property of CSS_STYLE_PROPERTIES) {
      const written = lastWritten?.[property];
      if (written && (
        element.style.getPropertyValue(property) !== written.value
        || element.style.getPropertyPriority(property) !== written.priority
      )) continue;
      const entry = original[property];
      if (entry?.value) element.style.setProperty(property, entry.value, entry.priority || "");
      else element.style.removeProperty(property);
    }
  }

  function syncCssDraftControls() {
    const draft = state.cssDraft;
    if (!draft) return;
    for (const name of Object.keys(CSS_DRAFT_FIELDS)) {
      cssPanel.querySelector(`[data-css-range='${name}']`).value = String(draft.values[name]);
      cssPanel.querySelector(`[data-css-number='${name}']`).value = String(draft.values[name]);
    }
    cssPanel.querySelector("[data-css-color]").value = draft.borderColor;
  }

  function cssDraftDeltas() {
    const draft = state.cssDraft;
    if (!draft) return {};
    const deltas = {};
    for (const name of Object.keys(CSS_DRAFT_FIELDS)) {
      if (draft.values[name] !== draft.initialValues[name]) {
        deltas[name] = { from: draft.initialValues[name], to: draft.values[name] };
      }
    }
    if (draft.borderColor !== draft.initialBorderColor) {
      deltas.borderColor = { from: draft.initialBorderColor, to: draft.borderColor };
    }
    return deltas;
  }

  function serializeCssDraft() {
    if (!state.cssDraft || !state.selectedTarget) return null;
    const deltas = cssDraftDeltas();
    const submitted = Boolean(state.cssDraftProposal);
    return {
      target: clonePlainData(state.selectedTarget),
      values: {
        ...state.cssDraft.values,
        borderColor: state.cssDraft.borderColor,
      },
      cssDeltas: deltas,
      status: submitted ? "submitted" : "previewing",
      submitted,
    };
  }

  function buildEditFocus() {
    const css = serializeCssDraft();
    const focusTarget = css?.target
      || state.selectedTarget
      || state.areaSelection?.candidates?.[0]
      || null;
    const kind = css
      ? "css-draft"
      : state.areaSelection
        ? "area"
        : state.selectedTarget
          ? "component"
          : "none";
    return {
      kind,
      selector: focusTarget?.selector || "",
      classHints: Array.isArray(focusTarget?.classHints)
        ? focusTarget.classHints.slice(0, MAX_CLASS_HINTS)
        : Array.isArray(focusTarget?.classes) ? focusTarget.classes.slice(0, MAX_CLASS_HINTS) : [],
      parentPath: Array.isArray(focusTarget?.parentPath) ? focusTarget.parentPath.slice(0, MAX_PARENT_PATH) : [],
      styles: focusTarget?.styles || null,
      cssDeltas: css?.cssDeltas || {},
      submitted: Boolean(css?.submitted),
    };
  }

  function scheduleCssDraftPublish() {
    clearTimeout(cssDraftPublishTimer);
    cssDraftPublishTimer = setTimeout(() => {
      cssDraftPublishTimer = null;
      if (!state.enabled || !state.cssDraft) return;
      state.sequence += 1;
      void publishState(true);
    }, CSS_DRAFT_PUBLISH_MS);
  }

  function applyCssDraftPreview() {
    state.previewView = "preview";
    const draft = state.cssDraft;
    const element = draft?.element;
    if (!(element instanceof Element) || !element.isConnected) {
      cancelCssDraft();
      return;
    }
    const values = draft.values;
    element.style.setProperty("padding", `${values.paddingPx}px`);
    element.style.setProperty("margin", `${values.marginPx}px`);
    element.style.setProperty("border-radius", `${values.borderRadiusPx}px`);
    element.style.setProperty("border-width", `${values.borderWidthPx}px`);
    element.style.setProperty("border-color", draft.borderColor);
    element.style.setProperty("border-style", values.borderWidthPx > 0 ? "solid" : "none");
    element.style.setProperty("gap", `${values.gapPx}px`);
    draft.lastWritten = captureInlineCss(element);
    refreshSelectedTarget();
    render();
    updateReviewControls();
  }

  function cancelCssDraft({ publish = false } = {}) {
    clearTimeout(cssDraftPublishTimer);
    cssDraftPublishTimer = null;
    const draft = state.cssDraft;
    if (draft) restoreInlineCss(draft.element, draft.original, draft.lastWritten);
    state.cssDraft = null;
    state.cssDraftProposal = null;
    cssPanel.hidden = true;
    if (publish && state.enabled) {
      state.sequence += 1;
      refreshSelectedTarget();
      render();
      void publishState(true);
    }
  }

  function openCssDraft() {
    if (!state.selectedElement?.isConnected || !state.selectedTarget || state.areaSelection) {
      showToast("Select one component first, then open CSS.");
      return;
    }
    cancelCssDraft();
    const computed = getComputedStyle(state.selectedElement);
    const values = {
      paddingPx: numericCssValue(computed.paddingTop, 0, 96),
      marginPx: numericCssValue(computed.marginTop, -48, 96),
      borderRadiusPx: numericCssValue(computed.borderTopLeftRadius, 0, 64),
      borderWidthPx: numericCssValue(computed.borderTopWidth, 0, 12),
      gapPx: numericCssValue(computed.gap, 0, 64),
    };
    state.cssDraft = {
      element: state.selectedElement,
      original: captureInlineCss(state.selectedElement),
      initialValues: { ...values },
      values,
      borderColor: ASSISTANT_COLORS.includes(state.color) ? state.color : "#a78bfa",
      initialBorderColor: ASSISTANT_COLORS.includes(state.color) ? state.color : "#a78bfa",
      lastWritten: null,
    };
    syncCssDraftControls();
    cssPanel.querySelector("[data-css-status]").textContent = "";
    cssPanel.hidden = false;
    positionPanel(cssPanel);
  }

  function updateCssDraftValue(name, rawValue) {
    const draft = state.cssDraft;
    const meta = CSS_DRAFT_FIELDS[name];
    if (!draft || !meta) return;
    draft.values[name] = Math.round(clamp(rawValue, meta.min, meta.max));
    syncCssDraftControls();
    applyCssDraftPreview();
    scheduleCssDraftPublish();
  }

  function resetCssDraft() {
    if (!state.cssDraft) return;
    const withdrewProposal = Boolean(state.cssDraftProposal);
    restoreInlineCss(state.cssDraft.element, state.cssDraft.original, state.cssDraft.lastWritten);
    state.cssDraft.lastWritten = null;
    state.cssDraft.values = { ...state.cssDraft.initialValues };
    state.cssDraft.borderColor = state.cssDraft.initialBorderColor;
    state.cssDraftProposal = null;
    syncCssDraftControls();
    refreshSelectedTarget();
    render();
    cssPanel.querySelector("[data-css-status]").textContent = "Preview reset.";
    if (withdrewProposal && state.enabled) {
      state.sequence += 1;
      void publishState(true);
    }
  }

  function submitCssDraft(event) {
    if (!event.isTrusted || !state.cssDraft || !state.selectedTarget) return;
    state.cssDraftProposal = {
      proposalId: id("css-proposal"),
      target: state.selectedTarget,
      properties: {
        ...state.cssDraft.values,
        borderColor: state.cssDraft.borderColor,
      },
      note: "Owner-submitted visual CSS draft. It does not authorize a source edit.",
    };
    state.sequence += 1;
    cssPanel.querySelector("[data-css-status]").textContent = "Sent to your agent. This page is still a preview.";
    void publishState(true);
    showToast("CSS draft sent to Codex as a proposal.");
  }

  function penBarrelSelectRequested(event) {
    return event.pointerType === "pen"
      && event.isPrimary !== false
      && DRAWING_TOOLS.has(state.tool)
      && (event.button === 2 || (event.buttons & 2) === 2);
  }

  function penTipIsDown(event) {
    return event.pointerType !== "pen"
      || Number(event.pressure) > 0
      || (event.buttons & 1) === 1
      || (event.button === 0 && event.buttons !== 0);
  }

  function penEraserRequested(event) {
    return event.pointerType === "pen"
      && event.isPrimary !== false
      && (
        event.button === 5
        || (event.buttons & 32) === 32
        || event.inverted === true
        || event.eraser === true
      );
  }

  function armPenBarrelContextMenu(event, duration = 1200) {
    penBarrelContextMenuUntil = Date.now() + duration;
    penBarrelContextMenuPoint = {
      x: Number(event.clientX) || 0,
      y: Number(event.clientY) || 0,
      pointerId: event.pointerId,
    };
  }

  function enterTemporaryPenEraser(event) {
    if (!penEraserRequested(event) || temporaryEraserTool || temporarySelectTool) return false;
    temporaryEraserTool = state.tool;
    temporaryEraserPointerId = event.pointerId;
    state.tool = "eraser";
    toolbar.dataset.temporaryEraser = "true";
    updateToolUi();
    updateInputMode("PEN · ERASER");
    showToast("Pen eraser active — only your Vibink annotations can be erased.");
    return true;
  }

  function enterTemporaryPenSelect(event) {
    if (!penBarrelSelectRequested(event) || temporarySelectTool || temporaryEraserTool) return false;
    temporarySelectTool = state.tool;
    temporarySelectPointerId = event.pointerId;
    armPenBarrelContextMenu(event, 1800);
    state.tool = "select";
    toolbar.dataset.temporarySelect = "true";
    updateToolUi();
    updateInputMode("PEN · SELECT");
    showToast("Pen button held — temporary Select mode.");
    return true;
  }

  function restoreTemporaryPenTool(pointerId) {
    if (temporarySelectPointerId !== pointerId || !temporarySelectTool) return;
    state.tool = temporarySelectTool;
    temporarySelectTool = null;
    temporarySelectPointerId = null;
    toolbar.dataset.temporarySelect = "false";
    updateToolUi();
  }

  function restoreTemporaryPenEraser(pointerId) {
    if (temporaryEraserPointerId !== pointerId || !temporaryEraserTool) return;
    state.tool = temporaryEraserTool;
    temporaryEraserTool = null;
    temporaryEraserPointerId = null;
    toolbar.dataset.temporaryEraser = "false";
    updateToolUi();
  }

  function restoreTemporaryPenModes(event, force = false) {
    if (force || event.type === "pointerup" || !penEraserRequested(event)) restoreTemporaryPenEraser(event.pointerId);
    if (force || (event.buttons & 2) !== 2) restoreTemporaryPenTool(event.pointerId);
  }

  function forceRestoreTemporaryPenModes(nextTool = null) {
    const priorTool = temporaryEraserTool || temporarySelectTool;
    temporaryEraserTool = null;
    temporaryEraserPointerId = null;
    temporarySelectTool = null;
    temporarySelectPointerId = null;
    toolbar.dataset.temporaryEraser = "false";
    toolbar.dataset.temporarySelect = "false";
    if (nextTool || priorTool) state.tool = nextTool || priorTool;
    updateToolUi();
  }

  function cancelActivePointerGesture(nextTool = null) {
    try {
      if (drawingPointerId !== null && canvas.hasPointerCapture(drawingPointerId)) {
        canvas.releasePointerCapture(drawingPointerId);
      }
    } catch { /* The page may already have released the pointer. */ }
    cancelStrokeRenderFrame();
    drawingPointerId = null;
    stylusDrawing = false;
    state.draft = null;
    forceRestoreTemporaryPenModes(nextTool);
    if (state.enabled) {
      state.sequence += 1;
      schedulePublish();
    }
    render();
    flushPendingViewportInvalidation();
  }

  function selectOverlayTool(tool) {
    if (!TOOL_META[tool]) return;
    lineStartId = null;
    if (tool !== "hand") stylusTool = tool;
    selectedAnnotationIds.clear();
    cancelActivePointerGesture(tool);
    if (coloredTool(tool)) colorTool = coloredTool(tool);
    syncAnnotationColor();
    setColorPanel(false);
    setShapePanel(false);
    setSelectPanel(false);
    state.sequence += 1;
    showToast(TOOL_META[state.tool].label);
    schedulePublish();
  }

  function beginPagePointerInteraction(event, detectTemporaryModes = true) {
    if (!event.isTrusted) return;
    clearSelectionHover();
    if (eventFromOverlayChrome(event)) return;
    updatePointerAffordance(event);
    if (event.pointerType === "touch") {
      if (suppressTouchDuringPenStroke(event) || penPreviewTool || !event.isPrimary || state.tool === "hand") return;
    }
    if (isCompatibilityMouse(event)) return;
    if (!state.enabled) return;
    const shifted = shiftOnly(event);
    // Starting on an existing mark keeps Shift selection and dragging intact.
    const shiftedAnnotation = shifted ? [...state.annotations].reverse().find(item => annotationHitByEraser(item, normalizedPoint(event), 12)) : null;
    const shiftSelect = Boolean(shiftedAnnotation);
    if (shifted && !shiftSelect && !isInkTool(resolvePointerTool(event))) return;
    if (event.pointerType === "pen") registerStylusFromEvent(event);
    const temporaryEraser = !shiftSelect && detectTemporaryModes && enterTemporaryPenEraser(event);
    if (!shiftSelect && detectTemporaryModes && !temporaryEraser) enterTemporaryPenSelect(event);
    const pointerTool = shiftSelect ? "select" : resolvePointerTool(event);
    if (!pointerTool || pointerTool === "hand") return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if ((temporarySelectTool || temporaryEraserTool) && !penTipIsDown(event)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (drawingPointerId !== null && drawingPointerId !== event.pointerId) return;
    if (shiftSelect) lineStartId = null;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.pointerType === "pen") stylusDrawing = true;
    drawingPointerId = event.pointerId;
    drawingWithTouch = event.pointerType === "touch";
    syncCanvasHitTesting();
    try { canvas.setPointerCapture(event.pointerId); } catch { /* Window capture remains active. */ }
    state.sequence += 1;
    schedulePublish();
    const point = normalizedPoint(event);
    if (["select", "ruler"].includes(pointerTool)) {
      const annotation = shiftedAnnotation || [...state.annotations].reverse().find((item) => (pointerTool === "select" || item.type === "ruler") && annotationHitByEraser(item, point, 12));
      if (annotation) {
        const alreadySelected = selectedAnnotationIds.has(annotation.id);
        selectAnnotation(annotation, { additive: shiftSelect || alreadySelected });
        state.draft = pointerTool === "select" ? annotationTransform(event, { shiftSelect, toggleOnClick: shiftSelect && alreadySelected ? annotation.id : null }) : null;
        return;
      }
      selectedAnnotationIds.clear();
    }
    if (!["select", "ruler"].includes(pointerTool)) selectedAnnotationIds.clear();
    if (pointerTool === "eraser") {
      state.draft = { type: "eraser", changed: false, historySaved: false };
      eraseUserAnnotationsAt(point);
      return;
    }
    if (pointerTool === "select") {
      state.draft = {
        type: "selection",
        start: point,
        end: point,
        startClientX: event.clientX,
        startClientY: event.clientY,
        dragging: false,
      };
      return;
    }
    if (pointerTool === "text") {
      // Don't bring up the touch keyboard if this becomes a two-finger pan.
      if (event.pointerType !== "touch") openTextEditor(point);
      return;
    }
    if (pointerTool === "pen" || pointerTool === "highlighter") {
      state.draft = { id: id(pointerTool), type: pointerTool, color: colorForTool(pointerTool), width: toolWidths[pointerTool], points: [point] };
      if (shifted) state.draft.straight = true;
      return;
    }
    state.draft = { id: id(pointerTool), type: pointerTool, color: colorForTool(pointerTool), start: point, end: point };
    if (pointerTool === "arrow") {
      state.draft.width = toolWidths.arrow;
      anchors.beginArrow(state.draft);
    }
    if (pointerTool === "rectangle") {
      if (shapeVariant === "circle") state.draft.type = "circle";
      if (shapeVariant === "rounded") state.draft.cornerRadius = 16;
    }
  }

  window.addEventListener("pointerdown", (event) => {
    beginPagePointerInteraction(event);
  }, true);

  window.addEventListener("pointermove", (event) => {
    if (!event.isTrusted) return;
    if (videoControls.dragging(event.pointerId)) return;
    shiftSelectionActive = Boolean(event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && !eventTargetsEditableControl(event));
    if (drawingPointerId === null) previewSelection(event);
    if (drawingPointerId !== event.pointerId && eventFromOverlayChrome(event)) {
      // Inside the same closed shadow root the window may see no pointerout.
      if (event.pointerType === "pen") leavePenSurface();
      return;
    }
    // The active pointer is already captured. Avoid hit testing and layout
    // changes for every high-frequency hardware sample.
    if (drawingPointerId !== event.pointerId || !state.draft?.points) updatePointerAffordance(event);
    else if (event.pointerType === "pen") movePenCursor(event);
    if (event.pointerType === "touch" && drawingPointerId !== event.pointerId) {
      suppressTouchDuringPenStroke(event);
      return;
    }
    if (isCompatibilityMouse(event) && drawingPointerId !== event.pointerId) return;
    if (event.pointerType === "pen" && penPreviewTool) event.stopImmediatePropagation();
    if (event.pointerType === "pen" && drawingPointerId === event.pointerId && !state.draft?.shiftSelect) {
      if ((temporarySelectTool || temporaryEraserTool) && !penTipIsDown(event)) {
        const draft = state.draft;
        const changed = draft?.type === "eraser" && draft.changed;
        const dragged = draft?.type === "selection" && (draft.dragging || Math.hypot(
          event.clientX - draft.startClientX,
          event.clientY - draft.startClientY,
        ) >= SELECT_DRAG_THRESHOLD_PX);
        state.draft = null;
        try { if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId); } catch { /* No capture. */ }
        drawingPointerId = null;
        stylusDrawing = false;
        if (draft?.type === "selection") {
          if (dragged) chooseArea(draft.start, normalizedPoint(event));
          else chooseTarget(event.clientX, event.clientY);
          armPenBarrelContextMenu(event);
        } else if (changed) {
          state.sequence += 1;
          schedulePublish();
        }
        if ((temporarySelectTool && (event.buttons & 2) !== 2) || (temporaryEraserTool && !penEraserRequested(event))) {
          restoreTemporaryPenModes(event);
        }
        render();
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (!temporaryEraserTool && !temporarySelectTool && penEraserRequested(event)) {
        state.draft = null;
        enterTemporaryPenEraser(event);
        state.draft = { type: "eraser", changed: false, historySaved: false };
        eraseUserAnnotationsAt(normalizedPoint(event));
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (!temporaryEraserTool && !temporarySelectTool && penBarrelSelectRequested(event)) {
        state.draft = {
          type: "selection",
          start: normalizedPoint(event),
          end: normalizedPoint(event),
          startClientX: event.clientX,
          startClientY: event.clientY,
          dragging: false,
        };
        enterTemporaryPenSelect(event);
        render();
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (temporaryEraserTool && !penEraserRequested(event)) {
        const changed = state.draft?.type === "eraser" && state.draft.changed;
        state.draft = null;
        try { if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId); } catch { /* No capture. */ }
        drawingPointerId = null;
        stylusDrawing = false;
        restoreTemporaryPenModes(event);
        if (changed) {
          state.sequence += 1;
          schedulePublish();
        }
        render();
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (temporarySelectTool && (event.buttons & 2) !== 2) {
        const draft = state.draft;
        const dragged = draft?.type === "selection" && (draft.dragging || Math.hypot(
          event.clientX - draft.startClientX,
          event.clientY - draft.startClientY,
        ) >= SELECT_DRAG_THRESHOLD_PX);
        state.draft = null;
        try { if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId); } catch { /* No capture. */ }
        drawingPointerId = null;
        stylusDrawing = false;
        if (draft?.type === "selection") {
          if (dragged) chooseArea(draft.start, normalizedPoint(event));
          else chooseTarget(event.clientX, event.clientY);
        }
        armPenBarrelContextMenu(event);
        restoreTemporaryPenModes(event);
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
    }
    if (event.pointerType === "pen" && drawingPointerId === null) {
      if (temporaryEraserTool && !penEraserRequested(event)) restoreTemporaryPenModes(event);
      if (temporarySelectTool && (event.buttons & 2) !== 2) restoreTemporaryPenModes(event);
      if ((temporarySelectTool || temporaryEraserTool) && penTipIsDown(event)) {
        beginPagePointerInteraction(event, false);
      }
    }
    if (!state.draft || drawingPointerId !== event.pointerId) return;
    if (temporarySelectTool) armPenBarrelContextMenu(event, 1800);
    event.preventDefault();
    event.stopImmediatePropagation();
    const point = normalizedPoint(event);
    if (state.draft.type === "annotation-move") {
      updateAnnotationMove(state.draft, event);
    } else if (state.draft.type === "eraser") {
      const coalesced = event.getCoalescedEvents?.() || [event];
      coalesced.forEach((pointerEvent) => eraseUserAnnotationsAt(normalizedPoint(pointerEvent)));
    } else if (state.draft.type === "selection") {
      state.draft.end = point;
      state.draft.dragging = state.draft.dragging || Math.hypot(
        event.clientX - state.draft.startClientX,
        event.clientY - state.draft.startClientY,
      ) >= SELECT_DRAG_THRESHOLD_PX;
    } else if (isInkTool(state.draft.type) && (state.draft.straight || shiftOnly(event))) {
      straightStroke(state.draft, point);
    } else if (state.draft.type === "pen" || state.draft.type === "highlighter") {
      const coalesced = event.getCoalescedEvents?.() || [event];
      const points = coalesced.length ? coalesced.map(normalizedPoint) : [point];
      state.draft.points = appendStrokePoints(state.draft.points, points);
    } else {
      state.draft.end = point;
    }
    queueStrokeRender();
  }, true);

  window.addEventListener("pointerup", (event) => {
    if (!event.isTrusted) return;
    if (videoControls.dragging(event.pointerId)) return;
    if (event.pointerType === "touch" && drawingPointerId !== event.pointerId) {
      suppressTouchDuringPenStroke(event);
      return;
    }
    if (eventFromOverlayChrome(event) && drawingPointerId !== event.pointerId) return;
    if (drawingPointerId !== event.pointerId) {
      if (event.pointerType === "pen") {
        const wasBarrelSelection = temporarySelectPointerId === event.pointerId;
        restoreTemporaryPenModes(event);
        markPenActivity();
        if (wasBarrelSelection) {
          armPenBarrelContextMenu(event, 900);
          event.preventDefault();
          event.stopImmediatePropagation();
        }
      }
      return;
    }
    cancelStrokeRenderFrame();
    schedulePublish();
    if (!state.draft && state.tool !== "text" && stylusTool !== "text") {
      try { if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId); } catch { /* No capture. */ }
      if (drawingPointerId === event.pointerId) drawingPointerId = null;
      if (event.pointerType === "pen") {
        markPenActivity();
        stylusDrawing = false;
      }
      restoreTemporaryPenModes(event);
      flushPendingViewportInvalidation();
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    const draft = state.draft;
    state.draft = null;
    try { if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId); } catch { /* No capture. */ }
    if (drawingPointerId === event.pointerId) drawingPointerId = null;
    if (event.pointerType === "pen") {
      markPenActivity();
      stylusDrawing = false;
    }
    if (!draft && state.tool === "text" && event.pointerType === "touch") openTextEditor(normalizedPoint(event));
    if (draft?.type === "eraser") {
      if (draft.changed) {
        state.sequence += 1;
        schedulePublish();
      }
      restoreTemporaryPenModes(event);
      render();
      flushPendingViewportInvalidation();
      return;
    }
    if (draft?.type === "annotation-move") {
      updateAnnotationMove(draft, event);
      saveAnnotationTransform(draft);
      if (!draft.dragged && draft.toggleOnClick) { selectedAnnotationIds.delete(draft.toggleOnClick); showToast(`${selectedAnnotationIds.size} selected.`); }
      restoreTemporaryPenModes(event); syncCanvasHitTesting(); render(); flushPendingViewportInvalidation();
      return;
    }
    if (draft?.type === "selection") {
      const dragged = draft.dragging || Math.hypot(
        event.clientX - draft.startClientX,
        event.clientY - draft.startClientY,
      ) >= SELECT_DRAG_THRESHOLD_PX;
      if (dragged) chooseArea(draft.start, normalizedPoint(event));
      else chooseTarget(event.clientX, event.clientY);
      if (temporarySelectTool) armPenBarrelContextMenu(event);
      restoreTemporaryPenModes(event);
      flushPendingViewportInvalidation();
      return;
    }
    if (draft?.straight) straightStroke(draft, normalizedPoint(event));
    else if (draft?.points) draft.points = appendStrokePoints(draft.points, [normalizedPoint(event)]);
    if (draft?.type === "arrow") draft.end = normalizedPoint(event);
    if (draft && draft.type !== "selection") commit(draft);
    else render();
    restoreTemporaryPenModes(event);
    flushPendingViewportInvalidation();
  }, true);

  function interruptActiveStroke(event) {
    if (!event.isTrusted) return;
    if (event.pointerType === "touch" && drawingPointerId !== event.pointerId) {
      suppressTouchDuringPenStroke(event);
      return;
    }
    if (drawingPointerId !== event.pointerId) {
      if (temporarySelectPointerId === event.pointerId || temporaryEraserPointerId === event.pointerId) {
        forceRestoreTemporaryPenModes();
      }
      return;
    }
    cancelStrokeRenderFrame();
    schedulePublish();
    const draft = state.draft;
    state.draft = null;
    try { if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId); } catch { /* No capture. */ }
    if (drawingPointerId === event.pointerId) drawingPointerId = null;
    if (event.pointerType === "pen") {
      markPenActivity();
      stylusDrawing = false;
    } else {
      stylusDrawing = false;
    }
    if (draft?.type === "eraser") {
      if (draft.changed) {
        state.sequence += 1;
        schedulePublish();
      }
    } else if (draft && !["selection", "annotation-move"].includes(draft.type)) {
      commit(draft);
    }
    restoreTemporaryPenModes(event, true);
    syncCanvasHitTesting();
    render();
    flushPendingViewportInvalidation();
  }

  window.addEventListener("pointercancel", interruptActiveStroke, true);
  canvas.addEventListener("lostpointercapture", interruptActiveStroke);
  window.addEventListener("lostpointercapture", interruptActiveStroke, true);
  window.addEventListener("pointerover", (event) => {
    if (!state.enabled || !event.isTrusted || event.pointerType !== "pen") return;
    if (eventFromOverlayChrome(event)) {
      leavePenSurface();
      return;
    }
    updatePointerAffordance(event);
    if (penPreviewTool) event.stopImmediatePropagation();
  }, true);
  // The first boundary event can already target a page element. Suppress its
  // enter and compatibility mouse events while the canvas takes over.
  for (const name of ["pointerenter", "mouseover", "mouseenter", "mousemove"]) {
    window.addEventListener(name, event => {
      if (!penPreviewTool || !event.isTrusted || (event.pointerType && event.pointerType !== "pen")) return;
      if (!eventFromOverlayChrome(event)) event.stopImmediatePropagation();
    }, true);
  }
  function endPenProximity(event) {
    if (!event.isTrusted || event.pointerType !== "pen" || event.relatedTarget) return;
    leavePenSurface();
    if (drawingPointerId === null && (temporarySelectPointerId === event.pointerId || temporaryEraserPointerId === event.pointerId)) {
      forceRestoreTemporaryPenModes();
    }
  }
  window.addEventListener("pointerout", endPenProximity, true);
  window.addEventListener("pointercancel", endPenProximity, true);
  window.addEventListener("blur", leavePenSurface);
  document.addEventListener("visibilitychange", () => { if (document.hidden) leavePenSurface(); });
  window.addEventListener("contextmenu", (event) => {
    if (!event.isTrusted) return;
    if (withinPenCompatibilityWindow() && event.pointerType !== "mouse") {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (Date.now() > penBarrelContextMenuUntil) return;
    if (event.pointerType === "mouse" || (event.pointerType && event.pointerType !== "pen")) return;
    if (penBarrelContextMenuPoint && Math.hypot(
      event.clientX - penBarrelContextMenuPoint.x,
      event.clientY - penBarrelContextMenuPoint.y,
    ) > 48) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    penBarrelContextMenuUntil = 0;
    penBarrelContextMenuPoint = null;
  }, true);
  for (const eventName of ["touchstart", "touchmove", "touchend", "touchcancel"]) {
    window.addEventListener(eventName, (event) => {
      suppressTouchDuringPenStroke(event);
    }, { capture: true, passive: false });
  }

  // Chrome scales the page and its fixed ink canvas together. Leave pinch
  // enabled from the first contact, while routing parallel drags to panels.
  // Use the two contacts on this canvas only (never toolbar or camera drags).
  function touchCenter(touches) {
    return {
      x: Math.round((touches[0].clientX + touches[1].clientX) / 2),
      y: Math.round((touches[0].clientY + touches[1].clientY) / 2),
    };
  }

  function touchSpan(touches) {
    return Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);
  }

  function scrollChain({ x, y }) {
    const chain = [];
    let node = deepestElementFromPoint(x, y);
    while (node) {
      const doc = node.ownerDocument;
      const root = node === doc.scrollingElement;
      const style = getComputedStyle(node);
      const allows = overflow => root ? !["hidden", "clip"].includes(overflow) : /^(auto|scroll|overlay)$/.test(overflow);
      const horizontal = allows(style.overflowX) && node.scrollWidth > node.clientWidth;
      const vertical = allows(style.overflowY) && node.scrollHeight > node.clientHeight;
      if (horizontal || vertical) {
        chain.push({ node, horizontal, vertical, chainX: style.overscrollBehaviorX === "auto", chainY: style.overscrollBehaviorY === "auto" });
      }
      node = root ? doc.defaultView?.frameElement : node.assignedSlot || node.parentElement || node.getRootNode().host;
    }
    return chain;
  }

  canvas.addEventListener("touchstart", event => {
    if (!event.isTrusted || !state.enabled || state.tool === "hand" || penPreviewTool || stylusDrawing) return;
    event.stopPropagation();
    if (event.targetTouches.length !== 2 || drawingPointerId === null || !drawingWithTouch) return;
    const before = state.draft?.beforeErase;
    if (before) {
      state.annotations = before.annotations;
      state.history = before.history;
      state.redo = before.redo;
      lineStartId = before.lineStartId;
    }
    cancelActivePointerGesture();
    const center = touchCenter(event.targetTouches);
    touchPan = { center, span: touchSpan(event.targetTouches), scale: visualViewport.scale };
  }, { passive: true });

  canvas.addEventListener("touchmove", event => {
    if (!event.isTrusted || !touchPan || !state.enabled || event.targetTouches.length !== 2) return;
    event.stopPropagation();
    const center = touchCenter(event.targetTouches);
    let dx = touchPan.center.x - center.x, dy = touchPan.center.y - center.y;
    if (!touchPan.mode) {
      // Choose once, after a few screen pixels of movement. Cancelling
      // Chrome's first drag also cancels its pinch recognizer for this gesture.
      const spread = Math.abs(touchSpan(event.targetTouches) - touchPan.span);
      const travel = Math.hypot(dx, dy);
      if (Math.max(spread, travel) * touchPan.scale < 4) return;
      touchPan.mode = spread > travel ? "zoom" : "scroll";
      updateInputMode(touchPan.mode === "zoom" ? "TOUCH · ZOOM" : "TOUCH · SCROLL");
      if (touchPan.mode === "scroll") touchPan.chain = scrollChain(touchPan.center);
    }
    if (touchPan.mode === "zoom") return;
    // Only Chrome can pan the magnified visual viewport across a page
    // with no layout overflow. Keep nested scrolling under the fingers.
    if (touchPan.scale > 1 && touchPan.chain.every(entry => entry.node === document.scrollingElement)) return;
    if (event.cancelable) event.preventDefault();
    touchPan.center = center;
    for (const { node, horizontal, vertical, chainX, chainY } of touchPan.chain) {
      if (!node.isConnected || !((horizontal && dx) || (vertical && dy))) continue;
      const left = node.scrollLeft, top = node.scrollTop;
      node.scrollBy({ left: horizontal ? dx : 0, top: vertical ? dy : 0, behavior: "instant" });
      // Only pass unused distance to the parent, respecting containment.
      if (horizontal) dx = chainX ? dx - (node.scrollLeft - left) : 0;
      if (vertical) dy = chainY ? dy - (node.scrollTop - top) : 0;
      if (!dx && !dy) break;
    }
  }, { passive: false });

  function finishTouchPan(event) {
    if (!event.isTrusted || !touchPan) return;
    if (event.targetTouches.length === 2) touchPan.center = touchCenter(event.targetTouches);
    else if (event.targetTouches.length < 2) {
      touchPan = null;
      updateInputMode(state.tool === "hand" ? "TOUCH · PAGE" : "TOUCH · " + state.tool.toUpperCase());
    }
  }
  canvas.addEventListener("touchend", finishTouchPan);
  canvas.addEventListener("touchcancel", finishTouchPan);
  window.addEventListener("blur", () => { touchPan = null; });

  textEditor.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      closeTextEditor(true);
    } else if (event.key === "Escape") {
      closeTextEditor(false);
    }
  });
  textEditor.addEventListener("blur", () => closeTextEditor(true));

  const proposalHead = proposalFrame.querySelector(".vb-proposal-head");
  const proposalResize = proposalFrame.querySelector(".vb-proposal-resize");
  const proposalLabel = proposalFrame.querySelector(".vb-proposal-label");
  proposalHead.addEventListener("pointerdown", (event) => {
    if (event.target === proposalLabel) return;
    beginProposalDrag(event, "move");
  });
  proposalHead.addEventListener("pointermove", moveProposalDrag);
  proposalHead.addEventListener("pointerup", endProposalDrag);
  proposalHead.addEventListener("pointercancel", endProposalDrag);
  proposalResize.addEventListener("pointerdown", (event) => beginProposalDrag(event, "resize"));
  proposalResize.addEventListener("pointermove", moveProposalDrag);
  proposalResize.addEventListener("pointerup", endProposalDrag);
  proposalResize.addEventListener("pointercancel", endProposalDrag);
  proposalLabel.addEventListener("change", () => {
    if (!state.activeProposal) return;
    state.activeProposal.label = redact(proposalLabel.value, 120) || "Visual proposal";
    proposalLabel.value = state.activeProposal.label;
    publishProposalAdjustment();
  });
  proposalFrame.querySelectorAll("[data-decision]").forEach((button) => {
    button.addEventListener("click", (event) => {
      if (!event.isTrusted || !state.activeProposal) return;
      const response = createProposalResponse(button.dataset.decision);
      if (!response) return;
      state.proposalResponse = response;
      state.sequence += 1;
      clearActiveProposal();
      render();
      void publishState(true);
      showToast(response.status === "approved"
        ? "Visual direction approved. This does not change source by itself."
        : "Visual proposal rejected.");
    });
  });

  function isolateOverlayControls(root, { preservePageFocus = false } = {}) {
    root.addEventListener("pointerdown", (event) => {
      event.stopPropagation();
      if (preservePageFocus && event.composedPath().some((node) => node instanceof HTMLButtonElement)) {
        event.preventDefault();
      }
    });
    for (const eventName of ["mousedown", "mouseup", "click", "touchstart", "touchend"]) {
      root.addEventListener(eventName, (event) => event.stopPropagation());
    }
  }

  isolateOverlayControls(toolbar, { preservePageFocus: true });
  isolateOverlayControls(areaActions);
  isolateOverlayControls(feedbackPanel);
  isolateOverlayControls(cssPanel);
  isolateOverlayControls(proposalFrame);
  isolateOverlayControls(colorPanel);
  isolateOverlayControls(shapePanel);
  isolateOverlayControls(selectPanel);
  isolateOverlayControls(rulerLabels);
  isolateOverlayControls(resizeHandles);
  for (const button of resizeHandles.children) {
    button.addEventListener("pointerdown", event => {
      if (!event.isTrusted || event.button !== 0 || !state.enabled || drawingPointerId !== null) return;
      if (!selectedAnnotations().length) return;
      event.preventDefault(); event.stopPropagation(); clearSelectionHover();
      drawingPointerId = event.pointerId;
      drawingWithTouch = false;
      stylusDrawing = event.pointerType === "pen";
      state.draft = annotationTransform(event, {resizeHandle:button.dataset.resizeHandle});
      try { canvas.setPointerCapture(event.pointerId); } catch { /* Window listeners still complete the gesture. */ }
      state.sequence += 1; schedulePublish();
    });
    button.addEventListener("keydown", event => {
      if (!event.isTrusted || !["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(event.key) || event.ctrlKey || event.metaKey || event.altKey || drawingPointerId !== null) return;
      if (!selectedAnnotations().length) return;
      event.preventDefault(); event.stopPropagation(); clearSelectionHover();
      const amount = event.shiftKey ? 10 : 2;
      const delta = {ArrowLeft:[-amount,0],ArrowRight:[amount,0],ArrowUp:[0,-amount],ArrowDown:[0,amount]}[event.key];
      const draft = annotationTransform({clientX:0,clientY:0}, {resizeHandle:button.dataset.resizeHandle});
      updateAnnotationResize(draft,{clientX:delta[0],clientY:delta[1]}); saveAnnotationTransform(draft); syncCanvasHitTesting(); render();
    });
  }

  const eraserButton = toolbar.querySelector("[data-tool='eraser']");
  const eraserSlot = document.createElement("span"); eraserSlot.className = "vb-eraser-slot";
  const eraserIcon = eraserButton.querySelector(".vb-icon"); eraserIcon.replaceWith(eraserSlot); eraserSlot.append(eraserIcon);
  eraserSlot.insertAdjacentHTML("beforeend", "<svg class='vb-eraser-ring' viewBox='0 0 24 24' aria-hidden='true'><circle cx='12' cy='12' r='9' fill='none' stroke='currentColor' opacity='.35' stroke-width='1.5'/><circle data-hold-meter cx='12' cy='12' r='9' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' pathLength='1' stroke-dasharray='1' stroke-dashoffset='1' transform='rotate(-90 12 12)'/></svg>");
  const eraserMeter = eraserSlot.querySelector("[data-hold-meter]");
  const eraserLabel = eraserButton.querySelector(".vb-control-label");
  eraserLabel.classList.add("vb-eraser-label");
  eraserLabel.setAttribute("aria-hidden", "true");
  eraserLabel.innerHTML = "<span data-label='normal'>Eraser</span><span data-label='clear'>Erase all</span>";
  const ERASER_HOLD_MS = 500;
  let eraserHoldTimer = null, eraserHoldConsumed = false, eraserMeterAnimation = null;
  function resetEraserMeter() {
    eraserLabel.dataset.holding = "false";
    eraserMeterAnimation?.cancel(); eraserMeterAnimation = null;
    eraserMeter.style.strokeDashoffset = "1"; eraserSlot.dataset.holding = "false";
  }
  let holdingKey = null;
  function cancelEraserHold(event) {
    if (holdingKey && event?.type?.startsWith("pointer")) return;
    holdingKey = null;
    eraserLabel.dataset.holding = "false";
    clearTimeout(eraserHoldTimer); eraserHoldTimer = null;
    if (!eraserMeterAnimation) return;
    const offset = Number.parseFloat(getComputedStyle(eraserMeter).strokeDashoffset);
    eraserMeterAnimation.cancel();
    if (offset >= 1 || reducedMotionQuery?.matches) { resetEraserMeter(); return; }
    const drain = eraserMeter.animate([{strokeDashoffset: String(offset)}, {strokeDashoffset:"1"}], {duration:120,easing:"ease-out",fill:"forwards"});
    eraserMeterAnimation = drain;
    drain.onfinish = () => { if (eraserMeterAnimation === drain) resetEraserMeter(); };
  }
  function beginEraserHold(key = null) {
    cancelEraserHold(); resetEraserMeter(); eraserHoldConsumed = false;
    holdingKey = key;
    eraserSlot.dataset.holding = "true";
    eraserLabel.dataset.holding = "true";
    eraserMeterAnimation = eraserMeter.animate([{strokeDashoffset:"1"},{strokeDashoffset:"0"}], {duration:ERASER_HOLD_MS,easing:"linear",fill:"forwards"});
    eraserHoldTimer = setTimeout(() => {
      eraserHoldTimer = null; resetEraserMeter();
      if (!state.enabled) return;
      eraserHoldConsumed = !key;
      selectOverlayTool("eraser"); clearAnnotations();
    }, ERASER_HOLD_MS);
  }
  eraserButton.addEventListener("pointerdown", event => {
    if (event.isTrusted && event.button === 0 && state.enabled) beginEraserHold();
  });
  eraserButton.addEventListener("pointerleave", cancelEraserHold);
  eraserButton.addEventListener("keydown", event => {
    if (event.repeat && ["Enter", " "].includes(event.key)) event.preventDefault();
  });
  window.addEventListener("pointerup", cancelEraserHold, true);
  window.addEventListener("pointercancel", cancelEraserHold, true);
  window.addEventListener("blur", cancelEraserHold);
  window.addEventListener("blur", clearSelectionHover);
  window.addEventListener("blur", () => { shiftSelectionActive = false; syncCanvasHitTesting(); });
  window.addEventListener("blur", () => { if (state.draft?.type === "annotation-move") cancelActivePointerGesture(); });
  window.addEventListener("pointerout", event => { if (!event.relatedTarget) clearSelectionHover(); }, true);
  document.addEventListener("visibilitychange", () => { if (document.hidden) clearSelectionHover(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) cancelEraserHold(); });

  toolbar.querySelectorAll("[data-tool]").forEach((button) => {
    if (Object.hasOwn(WIDTH_DEFAULTS, button.dataset.tool)) {
      button.setAttribute("aria-controls", colorPanel.id);
      button.setAttribute("aria-expanded", "false");
    }
    if (button === selectButton) return;
    button.addEventListener("click", (event) => {
      if (button.dataset.tool === "eraser") {
        if (!event.isTrusted) return;
        if (eraserHoldConsumed) { eraserHoldConsumed = false; return; }
        if (state.tool === "eraser") { clearAnnotations(); return; }
      }
      if (button === shapeButton && state.tool === "rectangle") { setShapePanel(shapePanel.hidden); return; }
      if (Object.hasOwn(WIDTH_DEFAULTS, button.dataset.tool) && state.tool === button.dataset.tool) {
        setColorPanel(colorPanel.hidden); return;
      }
      selectOverlayTool(button.dataset.tool);
    });
  });
  function setColorPanel(open) {
    colorPanel.hidden = !open;
    colorButton.setAttribute("aria-expanded", String(Boolean(open)));
    for (const tool of Object.keys(WIDTH_DEFAULTS)) toolbar.querySelector(`[data-tool='${tool}']`).setAttribute("aria-expanded", String(Boolean(open && colorTool === tool)));
    if (open) positionPanel(colorPanel);
  }
  function setSelectPanel(open) {
    selectPanel.hidden = !open; selectButton.setAttribute("aria-expanded",String(Boolean(open)));
    if (open) positionPanel(selectPanel);
  }
  selectPanel.querySelector("[data-panel-close='select']").addEventListener("click",()=>{setSelectPanel(false);selectButton.focus();});
  function setShapePanel(open) {
    shapePanel.hidden = !open;
    shapeButton.setAttribute("aria-expanded", String(Boolean(open)));
    shapePanel.querySelectorAll("[data-shape]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.shape === shapeVariant)));
    if (open) positionPanel(shapePanel);
  }
  shapePanel.querySelectorAll("[data-shape]").forEach((button) => button.addEventListener("click", () => {
    shapeVariant = button.dataset.shape;
    selectOverlayTool("rectangle");
    showToast(`${button.getAttribute("aria-label")} selected. Drag to draw; click Shape again for options.`);
    shapeButton.focus();
  }));
  function syncAnnotationColor() {
    state.color = toolColors[colorTool];
    if (penPreviewTool) updatePenTip(penPreviewTool);
    colorInput.value = state.color;
    colorButton.querySelector(".vb-color-swatch").style.background = state.color;
    const label = `${TOOL_META[colorTool].shortLabel} color`;
    colorButton.title = label; colorButton.setAttribute("aria-label", label);
    colorPanel.setAttribute("aria-label",label);
    colorPanel.querySelector(".vb-color-bucket").style.color=state.color;
    thicknessControl.hidden = !Object.hasOwn(WIDTH_DEFAULTS, colorTool);
    if (!thicknessControl.hidden) {
      thicknessInput.value = String(toolWidths[colorTool]);
      thicknessInput.setAttribute("aria-label", `${TOOL_META[colorTool].shortLabel} thickness`);
      thicknessInput.setAttribute("aria-valuetext", `${toolWidths[colorTool]} pixels`);
      thicknessInput.style.setProperty("--stroke-color", state.color);
      thicknessInput.style.setProperty("--stroke-size", `${toolWidths[colorTool]}px`);
      thicknessInput.style.setProperty("--knob-size", `${Math.max(14, toolWidths[colorTool] + 8)}px`);
    }
    for(const swatch of colorPanel.querySelectorAll("[data-annotation-color]"))swatch.setAttribute("aria-pressed",String(swatch.dataset.annotationColor===state.color));
    for(const [tool,color] of Object.entries(toolColors)) {
      const button=toolbar.querySelector(`[data-tool='${tool}']`);
      if(!button)continue;
      const dot=button.querySelector(".vb-tool-color");dot.style.backgroundColor=color;dot.dataset.color=color;
      const meta=TOOL_META[tool];
      button.title=`${meta.label}${meta.shortcut ? ` (${meta.shortcut})` : ""} · color ${color}${Object.hasOwn(WIDTH_DEFAULTS,tool) ? " · click again for color and thickness" : ""}`;
      if (isInkTool(tool)) button.title += " · Shift-drag or click then Shift-click for a straight line";
      button.setAttribute("aria-label",`${meta.label} · color ${color}`);
    }
  }
  function applyAnnotationColor(color) {
    if (!/^#[0-9a-f]{6}$/i.test(color)) return;
    toolColors[colorTool] = color.toLowerCase(); changedToolColors.add(colorTool);
    syncAnnotationColor();
    void chrome.storage.local.set({ [colorKey(colorTool)]: toolColors[colorTool] });
  }
  syncAnnotationColor();
  void chrome.storage.local.get(Object.keys(COLOR_DEFAULTS).map(colorKey)).then(stored => {
    for (const tool of Object.keys(COLOR_DEFAULTS)) {
      const saved = stored[colorKey(tool)];
      if (!changedToolColors.has(tool) && typeof saved === "string" && /^#[0-9a-f]{6}$/i.test(saved)) toolColors[tool] = saved.toLowerCase();
    }
    syncAnnotationColor();
  });
  colorButton.addEventListener("click", () => setColorPanel(colorPanel.hidden));
  colorPanel.querySelector("[data-panel-close='color']").addEventListener("click", () => { setColorPanel(false); colorButton.focus(); });
  colorPanel.querySelectorAll("[data-annotation-color]").forEach((button) => button.addEventListener("click", () => applyAnnotationColor(button.dataset.annotationColor)));
  colorInput.addEventListener("input", () => applyAnnotationColor(colorInput.value));
  function changeThickness(value) {
    if (!Object.hasOwn(WIDTH_DEFAULTS, colorTool)) return;
    toolWidths[colorTool] = Math.round(clamp(value, 1, 32));
    changedToolWidths.add(colorTool);
    syncAnnotationColor();
    void chrome.storage.local.set({ [widthKey(colorTool)]: toolWidths[colorTool] });
  }
  thicknessInput.addEventListener("input", () => changeThickness(Number(thicknessInput.value)));
  void chrome.storage.local.get(Object.keys(WIDTH_DEFAULTS).map(widthKey)).then(stored => {
    for (const tool of Object.keys(WIDTH_DEFAULTS)) {
      const saved = stored[widthKey(tool)];
      if (!changedToolWidths.has(tool) && Number.isInteger(saved) && saved >= 1 && saved <= 32) toolWidths[tool] = saved;
    }
    syncAnnotationColor();
  });
  toolbar.querySelector("[data-action='undo']").addEventListener("click", undo);
  toolbar.querySelector("[data-action='redo']").addEventListener("click", redo);
  selectPanel.querySelector("[data-action='stylus']").addEventListener("click", toggleStylusEnabled);
  cssButton.addEventListener("click", openCssDraft);
  toolbar.querySelector("[data-action='close']").addEventListener("click", () => setEnabled(false));
  feedbackPanel.querySelector("[data-panel-close='feedback']").addEventListener("click", () => setFeedbackPanel(false));
  cssPanel.querySelector("[data-panel-close='css']").addEventListener("click", () => cancelCssDraft({ publish: true }));
  feedbackPanel.querySelectorAll("[data-completion-response]").forEach((button) => {
    button.addEventListener("click", (event) => {
      if (!event.isTrusted) return;
      acknowledgeCompletion(button.dataset.completionResponse);
    });
  });
  for (const name of Object.keys(CSS_DRAFT_FIELDS)) {
    cssPanel.querySelector(`[data-css-range='${name}']`).addEventListener("input", (event) => {
      updateCssDraftValue(name, event.currentTarget.value);
    });
    cssPanel.querySelector(`[data-css-number='${name}']`).addEventListener("input", (event) => {
      updateCssDraftValue(name, event.currentTarget.value);
    });
  }
  cssPanel.querySelector("[data-css-color]").addEventListener("change", (event) => {
    if (!state.cssDraft || !ASSISTANT_COLORS.includes(event.currentTarget.value)) return;
    state.cssDraft.borderColor = event.currentTarget.value;
    applyCssDraftPreview();
    scheduleCssDraftPublish();
  });
  cssPanel.querySelector("[data-css-action='reset']").addEventListener("click", resetCssDraft);
  cssPanel.querySelector("[data-css-action='cancel']").addEventListener("click", () => cancelCssDraft({ publish: true }));
  cssPanel.querySelector("[data-css-action='submit']").addEventListener("click", submitCssDraft);
  function installHoldControl(button, {duration,visualDelay=0,holdLabel,canHold,onHold,onClick,onStart,onFinish,keyboardHold=true}) {
    const icon=button.querySelector(".vb-icon,.vb-logo"),slot=document.createElement("span");slot.className="vb-eraser-slot";
    icon.replaceWith(slot);slot.append(icon);
    slot.insertAdjacentHTML("beforeend","<svg class='vb-eraser-ring' viewBox='0 0 24 24' aria-hidden='true'><circle cx='12' cy='12' r='9' fill='none' stroke='currentColor' opacity='.35' stroke-width='1.5'/><circle data-action-hold-meter cx='12' cy='12' r='9' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' pathLength='1' stroke-dasharray='1' stroke-dashoffset='1' transform='rotate(-90 12 12)'/></svg>");
    const meter=slot.querySelector("[data-action-hold-meter]"),label=button.querySelector(".vb-control-label");
    if(label && holdLabel){const normal=label.textContent;label.classList.add("vb-eraser-label");label.textContent="";for(const [kind,text] of [["normal",normal],["clear",holdLabel]]){const span=document.createElement("span");span.dataset.label=kind;span.textContent=text;label.append(span);}label.setAttribute("aria-hidden","true");}
    let timer=null,revealTimer=null,animation=null,pointer=null,key=null,consumed=false,startPoint=null;
    const reset=()=>{clearTimeout(timer);clearTimeout(revealTimer);timer=null;revealTimer=null;animation?.cancel();animation=null;slot.dataset.holding="false";if(label)label.dataset.holding="false";};
    const finish=()=>{reset();pointer=null;key=null;startPoint=null;onFinish?.();};
    const start=event=>{
      reset();consumed=false;if(!canHold())return;
      onStart?.(event);
      const reveal=()=>{
        slot.dataset.holding="true";if(label)label.dataset.holding="true";
        animation=meter.animate([{strokeDashoffset:"1"},{strokeDashoffset:"0"}],{duration:duration-visualDelay,easing:"linear",fill:"forwards"});
      };
      if(visualDelay)revealTimer=setTimeout(reveal,visualDelay);else reveal();
      timer=setTimeout(()=>{reset();if(!canHold())return;consumed=true;onHold();},duration);
    };
    button.addEventListener("pointerdown",event=>{if(!event.isTrusted||event.button!==0)return;consumed=false;if(!canHold())return;event.preventDefault();pointer=event.pointerId;startPoint={x:event.clientX,y:event.clientY};start(event);});
    button.addEventListener("pointermove",event=>{if(pointer===event.pointerId&&startPoint&&Math.hypot(event.clientX-startPoint.x,event.clientY-startPoint.y)>8)consumed=true;});
    button.addEventListener("pointerleave",()=>{if(pointer!==null&&!button.hasPointerCapture(pointer)){consumed=true;finish();}});
    window.addEventListener("pointerup",event=>{if(pointer===event.pointerId)finish();},true);
    window.addEventListener("pointercancel",event=>{if(pointer===event.pointerId){consumed=true;finish();}},true);
    button.addEventListener("lostpointercapture",()=>{if(pointer!==null){consumed=true;finish();}});
    button.addEventListener("keydown",event=>{if(!event.isTrusted||!["Enter"," "].includes(event.key))return;event.preventDefault();if(event.repeat)return;if(!keyboardHold||!canHold()){onClick();return;}key=event.key;start(event);});
    button.addEventListener("keyup",event=>{if(event.key!==key)return;event.preventDefault();const completed=consumed;finish();if(!completed)onClick();consumed=false;});
    button.addEventListener("click",()=>{if(consumed){consumed=false;return;}onClick();});
    button.addEventListener("blur",()=>{if(key!==null){consumed=true;finish();}});
    window.addEventListener("blur",()=>{if(pointer!==null||key!==null)consumed=true;finish();});
    document.addEventListener("visibilitychange",()=>{if(document.hidden){if(pointer!==null||key!==null)consumed=true;finish();}});
    window.addEventListener("keydown",event=>{if(event.key==="Escape"&&(pointer!==null||key!==null)){consumed=true;finish();}},true);
  }

  const grip = toolbar.querySelector(".vb-grip");
  function controlDragOrigin(element, event) {
    const rect = controlRect(element);
    const { scale, offsetLeft, offsetTop } = visualViewport;
    return { dx: (event.clientX - offsetLeft) * scale - rect.left, dy: (event.clientY - offsetTop) * scale - rect.top };
  }
  function moveControl(element, event, origin) {
    const { scale, offsetLeft, offsetTop } = visualViewport;
    const x = (event.clientX - offsetLeft) * scale - origin.dx;
    const y = (event.clientY - offsetTop) * scale - origin.dy;
    element.style.left = Math.max(4, Math.min(innerWidth - element.offsetWidth - 4, x)) + "px";
    element.style.top = Math.max(4, Math.min(innerHeight - element.offsetHeight - 4, y)) + "px";
  }
  installHoldControl(selectButton, {
    duration:500,visualDelay:180,canHold:()=>state.enabled,
    onHold:()=>{selectOverlayTool("select");setSelectPanel(true);},
    onClick:()=>{if(state.tool==="select")setSelectPanel(selectPanel.hidden);else selectOverlayTool("select");},
  });
  let drag = null, suppressLogoClick = false;
  grip.addEventListener("pointerdown",event=>{
    if(!event.isTrusted || event.button!==0 || !state.enabled)return;
    event.preventDefault();suppressLogoClick=false;
    drag={...controlDragOrigin(toolbar,event),x:event.clientX,y:event.clientY,pointerId:event.pointerId,moved:false};
    grip.setPointerCapture(event.pointerId);grip.dataset.dragging="true";
  });
  function finishLogoDrag() {
    const finished=drag;drag=null;grip.dataset.dragging="false";
    if(finished?.moved)suppressLogoClick=true;
    if(finished && grip.hasPointerCapture(finished.pointerId))grip.releasePointerCapture(finished.pointerId);
    if(finished?.moved){const rect=controlRect(toolbar);void chrome.storage.local.set({[STORAGE_POSITION]:{left:rect.left,top:rect.top}});}
  }
  window.addEventListener("pointerup",event=>{if(drag?.pointerId===event.pointerId)finishLogoDrag();},true);
  grip.addEventListener("pointercancel",()=>{suppressLogoClick=true;finishLogoDrag();});
  grip.addEventListener("lostpointercapture",()=>{if(drag){suppressLogoClick=true;finishLogoDrag();}});
  window.addEventListener("blur",finishLogoDrag);
  document.addEventListener("visibilitychange",()=>{if(document.hidden)finishLogoDrag();});
  grip.addEventListener("click",event=>{
    if(suppressLogoClick && event.detail!==0){suppressLogoClick=false;return;}
    if(!state.enabled)return;
    if(state.request || state.assistantMessage || state.activeProposal || state.activeCompletionRequest)setFeedbackPanel(feedbackPanel.hidden);
    else showToast(state.localOnly ? "Local toolbar. Nothing is shared with an agent." : state.bridgeConnected ? "Connected to your agent" : "Agent disconnected");
  });
  installHoldControl(diagnosticsButton, {
    duration:500, holdLabel:"Share errors", canHold:()=>state.enabled && !state.diagnosticsEnabled,
    onHold:()=>toggleDiagnostics(true),
    onClick:()=>{if(state.diagnosticsEnabled)toggleDiagnostics();else showToast("Hold Errors to share sanitized page errors for this session. Release early to cancel.");},
  });
  let suggestionPending = false;
  const hasSuggestionContext = () => Boolean(state.selectedTarget || state.areaSelection || state.annotations.length);
  installHoldControl(suggestButton, {
    duration:500, holdLabel:"Ask agent",
    canHold:()=>state.enabled && state.bridgeConnected && !suggestionPending && hasSuggestionContext(),
    onHold:async()=>{
      suggestionPending=true; suggestButton.setAttribute("aria-busy","true");
      try { copyPreview?.reset(); if (!await startVisualRequest()) showToast("Could not request suggestions. Check the connection and try again."); }
      finally { suggestionPending=false; suggestButton.setAttribute("aria-busy","false"); }
    },
    onClick:()=>{
      if (!state.bridgeConnected) { showToast("Reconnect your agent first."); return; }
      if (copyPreview?.hasTextSelection() || copyPreview?.canUse(state.selectedElement)) { void copyPreview.request(state.selectedElement); return; }
      showToast(!hasSuggestionContext() ? "Select text for copy suggestions, or hold Suggest for visual feedback." : "Hold Suggest to ask your agent for visual suggestions.");
    },
  });
  grip.addEventListener("pointermove", (event) => {
    if (!drag || !grip.hasPointerCapture(event.pointerId)) return;
    if(event.clientX===drag.x && event.clientY===drag.y)return;
    drag.moved=true;
    moveControl(toolbar, event, drag);
    toolbar.style.right = "auto";
    positionPanel(feedbackPanel);
    positionPanel(cssPanel);
    positionPanel(colorPanel);
    positionPanel(shapePanel);
    positionPanel(selectPanel);
    inkCache.clear();
    render();
  });

  function makePanelMovable(panel, handle) {
    let panelDrag = null;
    handle.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || event.target.closest?.("button,input,select")) return;
      panelDrag = controlDragOrigin(panel, event);
      handle.setPointerCapture(event.pointerId);
      event.preventDefault();
    });
    handle.addEventListener("pointermove", (event) => {
      if (!panelDrag || !handle.hasPointerCapture(event.pointerId)) return;
      moveControl(panel, event, panelDrag);
    });
    const finish = (event) => {
      panelDrag = null;
      if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
    };
    handle.addEventListener("pointerup", finish);
    handle.addEventListener("pointercancel", finish);
  }

  makePanelMovable(feedbackPanel, feedbackPanel.querySelector(".vb-panel-head"));
  makePanelMovable(cssPanel, cssPanel.querySelector("[data-css-drag]"));

  function addDiagnostic(kind, message) {
    if (!state.diagnosticsEnabled) return;
    state.diagnostics.push({
      level: kind === "warning" ? "warn" : "error",
      message: redact(`${kind}: ${message}`, 260),
      at: new Date().toISOString(),
    });
    state.diagnostics = state.diagnostics.slice(-MAX_DIAGNOSTICS);
    state.sequence += 1;
    schedulePublish();
  }

  window.addEventListener("error", (event) => {
    if (event.target && event.target !== window) {
      addDiagnostic("resource-error", event.target.tagName || "resource");
      return;
    }
    addDiagnostic("page-error", event.message || "Unknown page error");
  }, true);
  window.addEventListener("unhandledrejection", (event) => {
    addDiagnostic("unhandled-rejection", event.reason?.message || event.reason || "Unhandled rejection");
  });

  function refreshSelectedTarget() {
    const previous = JSON.stringify(state.selectedTarget);
    const resolved = selectionTracker.resolve();
    state.selectionStatus = resolved.status;
    if (["rebound", "reselect"].includes(resolved.status)) state.pendingSelectionInvalidation = true;
    if (resolved.element !== state.selectedElement && state.cssDraft) cancelCssDraft();
    state.selectedElement = resolved.element;
    if (!state.selectedElement?.isConnected) {
      if (state.cssDraft) cancelCssDraft();
      state.selectedElement = null;
      state.selectedTarget = null;
      if (previous !== "null") state.sequence += 1;
      if (resolved.status === "reselect") showToast("The selected component changed. Please select it again.");
      return;
    }
    state.selectedTarget = describeElement(state.selectedElement);
    if (JSON.stringify(state.selectedTarget) !== previous) state.sequence += 1;
  }

  function clearViewportBoundState({ preserveSelection = false, preserveInk = false, preserveArrows = false } = {}) {
    copyPreview?.reset();
    clearSelectionHover();
    selectedAnnotationIds.clear();
    setColorPanel(false);
    setShapePanel(false);
    setSelectPanel(false);
    state.pendingSelectionInvalidation = false;
    if (!preserveInk) inkCache.clear();
    state.previewView = "preview";
    state.ownerReviewIntent = null;
    state.requestPreviewDraft = null;
    if (state.request) state.request = { ...state.request, status: "context_changed", message: "Page context changed. Start a new request." };
    if (!preserveSelection) selectionTracker.clear();
    if (!state.enabled) { state.request = null; localMetrics.clear(); }
    if (drawingPointerId !== null && canvas.hasPointerCapture(drawingPointerId)) {
      canvas.releasePointerCapture(drawingPointerId);
    }
    drawingPointerId = null;
    stylusDrawing = false;
    forceRestoreTemporaryPenModes();
    cancelCssDraft();
    if (preserveInk) state.annotations = anchors.project(state.annotations);
    else {
      if (preserveArrows) {
        // Only same-page viewport changes may retain component pins.
        state.annotations = anchors.project(state.annotations.filter(item => item.type === "arrow"));
      } else {
        state.annotations = [];
      }
      state.history = [];
      state.redo = [];
    }
    state.assistantAnnotations = [];
    state.assistantOverlays = [];
    cancelAssistantOverlayExpiry();
    clearActiveProposal();
    state.activeCompletionRequest = null;
    state.draft = null;
    state.selectedElement = null;
    state.selectedTarget = null;
    if (preserveSelection) refreshSelectedTarget();
    state.areaSelection = null;
    state.completionAck = null;
    state.proposalResponse = null;
    state.cssDraftProposal = null;
    discardSnapshot();
    state.captureDataUrl = null;
    state.feedbackRevision = -1;
    textAnchor = null;
    textEditor.value = "";
    textEditor.hidden = true;
    clearTimeout(toastTimer);
    toastTimer = null;
    toast.textContent = "";
    toast.dataset.open = "false";
    state.assistantMessage = "";
    statusText.textContent = state.bridgeConnected ? DEFAULT_STATUS : DISCONNECTED_STATUS;
    renderAssistantOverlays();
    renderProposal();
    updateFeedbackPanel();
  }

  function advanceContext(options) {
    state.contextRevision += 1;
    state.sequence += 1;
    clearViewportBoundState(options);
    walkthrough?.invalidate();
    render();
  }

  function refreshNavigationContext() {
    const route = safeRoute();
    const fingerprint = navigationFingerprint();
    if (fingerprint !== lastNavigationFingerprint) {
      lastNavigationFingerprint = fingerprint;
      advanceContext();
    }
    return route;
  }

  function pageState() {
    const route = refreshNavigationContext();
    refreshSelectedTarget();
    const drawing = Boolean(drawingPointerId !== null || stylusDrawing || captureControls.dragging);
    if (drawing !== lastPublishedDrawing) {
      lastPublishedDrawing = drawing;
      state.sequence += 1;
    }
    return {
      enabled: state.enabled,
      pageInstanceId: state.pageInstanceId,
      activationEpoch: state.activationEpoch,
      sequence: state.sequence,
      contextRevision: state.contextRevision,
      pageUrl: location.origin + route,
      route,
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight,
        devicePixelRatio: Math.min(3, window.devicePixelRatio || 1),
        scrollX: Math.round(window.scrollX),
        scrollY: Math.round(window.scrollY),
      },
      tool: state.tool === "hand" ? "interact" : state.tool,
      stylusEnabled: Boolean(stylusEnabled),
      stylusTool: stylusEnabled && STYLUS_TOOLS.has(stylusTool) ? stylusTool : "none",
      drawing,
      selectionMode: state.areaSelection ? "area" : state.selectedTarget ? "component" : "none",
      target: state.selectedTarget,
      areaSelection: state.areaSelection,
      annotations: state.annotations
        .filter((annotation) => annotation.type !== "handwriting" && anchors.visible(annotation, null, 0))
        .map(serializableAnnotation),
      completionAck: state.completionAck,
      proposalResponse: state.proposalResponse,
      cssDraftProposal: state.cssDraftProposal,
      ownerReviewIntent: state.ownerReviewIntent,
      cssDraft: serializeCssDraft(),
      copySelection: copyPreview?.summary() || null,
      copyChoice: copyPreview?.choice() || null,
      editFocus: buildEditFocus(),
      diagnosticsEnabled: state.diagnosticsEnabled,
      diagnostics: state.diagnosticsEnabled ? state.diagnostics.slice(-MAX_DIAGNOSTICS) : [],
      captureConsented: Boolean(state.captureDataUrl),
      captureDataUrl: state.captureDataUrl,
      captureRect: state.captureRect || null,
      captureCapabilities: { regions:true, feedback:true },
      observedAt: new Date().toISOString(),
      walkthrough: walkthrough?.summary() || null,
    };
  }

  async function publishState(immediate = false, capture = {}) {
    clearTimeout(publishTimer);
    if (state.localOnly) return { ok: false, localOnly: true };
    if (!state.enabled && !immediate) return;
    const activationEpoch = state.activationEpoch;
    const probeRevision = ++bridgeProbeRevision;
    const startedAt = performance.now();
    const result = await send({
      type: "VIBINK_BRIDGE_REQUEST",
      pageInstanceId: state.pageInstanceId,
      activationEpoch,
      path: "/browser/state",
      options: { method: "POST", body: { ...pageState(), ...capture }, timeoutMs: 3200 },
    });
    localMetrics.record("publishMs", performance.now() - startedAt);
    if (!state.enabled || state.activationEpoch !== activationEpoch) return result;
    updateBridgeConnection(result.ok, probeRevision);
    return result;
  }

  function schedulePublish() {
    if (state.localOnly) return;
    clearTimeout(publishTimer);
    publishTimer = setTimeout(() => { void publishState(); }, 140);
  }

  function stopDiagnostics(message = "Diagnostics sharing stopped.") {
    const wasEnabled = state.diagnosticsEnabled;
    state.diagnosticsEnabled = false;
    state.diagnostics = [];
    diagnosticsButton.setAttribute("aria-pressed", "false");
    diagnosticsButton.title = "Hold to share sanitized page errors for this session; release early to cancel";
    diagnosticsButton.setAttribute("aria-label",diagnosticsButton.title);
    if (wasEnabled) state.sequence += 1;
    if (wasEnabled && message) showToast(message);
    return wasEnabled;
  }

  function toggleDiagnostics(allowEnable = false) {
    if (state.diagnosticsEnabled) {
      stopDiagnostics();
      schedulePublish();
      return;
    }
    if (!allowEnable || !state.enabled) return;
    state.diagnostics = [];
    state.diagnosticsEnabled = true;
    diagnosticsButton.setAttribute("aria-pressed", "true");
    diagnosticsButton.title = "Stop sharing page errors";
    diagnosticsButton.setAttribute("aria-label",diagnosticsButton.title);
    state.sequence += 1;
    showToast("Diagnostics sharing is on for this Vibink session.");
    schedulePublish();
  }

  function applyFeedback(feedback, authenticated = false) {
    if (!authenticated || !feedback || typeof feedback !== "object") return;
    if (feedback.pageInstanceId && feedback.pageInstanceId !== state.pageInstanceId) return;
    if (feedback.activationEpoch && Number(feedback.activationEpoch) !== state.activationEpoch) return;
    if (
      feedback.contextRevision !== null
      && feedback.contextRevision !== undefined
      && Number(feedback.contextRevision) !== state.contextRevision
    ) return;
    if (feedback.route && feedback.route !== safeRoute()) return;
    const incomingRequest = feedback.request;
    const requestChanged = Boolean(incomingRequest && (incomingRequest.requestId !== state.request?.requestId
      || incomingRequest.status !== state.request?.status));
    if (incomingRequest?.requestId) {
      const replacementRequest = state.request?.requestId !== incomingRequest.requestId;
      if (replacementRequest) {
        state.ownerReviewIntent = null;
        state.requestPreviewDraft = incomingRequest.basedOnSequence === state.sequence ? state.cssDraft : null;
      }
      if (state.request?.status !== incomingRequest.status) state.ownerReviewIntent = null;
      if (incomingRequest.ownerReviewIntent?.intentId === state.ownerReviewIntent?.intentId
        && incomingRequest.ownerReviewIntent?.acknowledgedAt) state.ownerReviewIntent = null;
      const targetLabel = state.request?.requestId === incomingRequest.requestId ? state.request.targetLabel
        : incomingRequest.basedOnSequence === state.sequence ? state.selectedTarget?.selector : "Request page context";
      state.request = { ...incomingRequest, targetLabel: targetLabel || "Selected page context" };
      if (replacementRequest) setReviewView("preview", { requestId: incomingRequest.requestId });
    }
    if (!incomingRequest && state.request && feedback.previousRequest?.requestId === state.request.requestId) {
      copyPreview?.reset();
      const reason = feedback.previousRequest.invalidationReason;
      state.request = { ...state.request, status: reason === "expired" ? "expired" : reason === "context_changed" ? "context_changed" : "superseded" };
      state.ownerReviewIntent = null;
      state.requestPreviewDraft = null;
      state.assistantAnnotations = [];
      state.assistantOverlays = [];
      state.assistantMessage = "";
      clearActiveProposal();
      renderAssistantOverlays();
      updateReviewControls();
      render();
      return;
    }
    if (state.request?.requestId && feedback.requestId !== state.request.requestId) return;
    copyPreview?.receive(feedback.copyOptions, feedback.requestId);
    let hasNewFeedback = requestChanged;
    const completionRequest = normalizeCompletionRequest(feedback.completionRequest);
    if (completionRequest && completionRequest.id !== lastAppliedCompletionId) {
      if (completionRequest.basedOnSequence !== state.sequence) {
        state.completionAck = {
          requestId: completionRequest.id,
          status: "conflict",
          basedOnSequence: completionRequest.basedOnSequence,
          resultingSequence: state.sequence + 1,
        };
        lastAppliedCompletionId = completionRequest.id;
        state.sequence += 1;
        void publishState(true);
      } else if (state.activeCompletionRequest?.id !== completionRequest.id) {
        state.activeCompletionRequest = completionRequest;
        hasNewFeedback = true;
        showToast(`${completionRequest.message} Open Info to answer.`, 5200);
      }
    } else if (!completionRequest && state.activeCompletionRequest) {
      state.activeCompletionRequest = null;
    }
    const incomingProposal = normalizeAssistantProposal(feedback.proposal);
    if (incomingProposal && state.activeProposal?.id !== incomingProposal.id) {
      if (incomingProposal.basedOnSequence !== state.sequence) {
        state.proposalResponse = {
          responseId: id("proposal-response"),
          proposalId: incomingProposal.id,
          status: "conflict",
          bounds: {
            x: incomingProposal.x,
            y: incomingProposal.y,
            width: incomingProposal.width,
            height: incomingProposal.height,
          },
          label: incomingProposal.label,
          color: incomingProposal.color,
        };
        state.sequence += 1;
        void publishState(true);
      } else {
        state.activeProposal = incomingProposal;
        state.proposalResponse = null;
        scheduleProposalExpiry();
        hasNewFeedback = true;
        showToast("Codex placed a visual draft. Drag or resize it, then approve or reject.", 5200);
      }
    } else if (!incomingProposal && state.activeProposal) {
      clearActiveProposal();
    }
    state.assistantAnnotations = Array.isArray(feedback.annotations)
      ? feedback.annotations.slice(-MAX_ANNOTATIONS).map(serializableAnnotation)
      : [];
    state.assistantOverlays = Array.isArray(feedback.overlays)
      ? feedback.overlays
        .map(normalizeAssistantOverlay)
        .filter(Boolean)
        .slice(-MAX_ASSISTANT_OVERLAYS)
      : [];
    scheduleAssistantOverlayExpiry();
    const messages = Array.isArray(feedback.messages) ? feedback.messages : [];
    const last = messages[messages.length - 1];
    const message = redact(last?.text || feedback.message || "", 500);
    const messageChanged = message !== state.assistantMessage;
    if (message && messageChanged) hasNewFeedback = true;
    state.assistantMessage = message;
    if (message) {
      statusText.textContent = message;
      if (messageChanged) showToast(message, 5000);
    } else {
      statusText.textContent = DEFAULT_STATUS;
    }
    if (hasNewFeedback && feedbackPanel.hidden) setInfoUnread(true);
    renderAssistantOverlays();
    renderProposal();
    updateFeedbackPanel();
    render();
  }

  async function pollFeedback() {
    clearTimeout(feedbackPollTimer);
    if (state.localOnly || polling || !state.enabled || !state.activationEpoch) return;
    polling = true;
    const activationEpoch = state.activationEpoch;
    const contextRevision = state.contextRevision;
    const probeRevision = ++bridgeProbeRevision;
    let result;
    try {
      result = await send({
        type: "VIBINK_BRIDGE_REQUEST",
        pageInstanceId: state.pageInstanceId,
        activationEpoch,
        path: "/feedback",
        options: {
          method: "POST",
          body: { afterFeedbackRevision: state.feedbackRevision, waitMs: 1500 },
          timeoutMs: 2200,
        },
      });
    } finally {
      polling = false;
      if (state.enabled) {
        // Older bridges return immediately and need the original polling interval.
        const delay = result?.ok && Number.isSafeInteger(result.feedbackRevision) ? 0 : 900;
        feedbackPollTimer = setTimeout(() => { void pollFeedback(); }, delay);
      }
    }
    if (!state.enabled || state.activationEpoch !== activationEpoch) return;
    updateBridgeConnection(result.ok, probeRevision);
    if (state.contextRevision !== contextRevision) return;
    if (result.ok) void walkthrough?.handleCommand(result.walkthroughCommand);
    const incomingRevision = Number(result.feedbackRevision ?? result.revision);
    if (result.ok && !result.unchanged && incomingRevision > state.feedbackRevision) {
      state.feedbackRevision = incomingRevision;
      applyFeedback(result.feedback, true);
    }
  }

  async function unregisterPageActivation() {
    if (state.localOnly) { state.activationEpoch = 0; return; }
    const activationEpoch = state.activationEpoch;
    if (!Number.isSafeInteger(activationEpoch) || activationEpoch < 1) return;
    await send({
      type: "VIBINK_BRIDGE_REQUEST",
      pageInstanceId: state.pageInstanceId,
      activationEpoch,
      path: "/browser/state",
      options: { method: "POST", body: pageState(), timeoutMs: 1800 },
    });
    await send({
      type: "VIBINK_STATE_CHANGED",
      pageInstanceId: state.pageInstanceId,
      activationEpoch,
      enabled: false,
    });
    if (state.activationEpoch === activationEpoch) state.activationEpoch = 0;
  }

  function queueStateChange(task) {
    return runStateChange(task);
  }

  async function applyEnabled(enabled, restoreOwner = null, localOnly = false) {
    if (enabled) {
      state.localOnly = localOnly;
      host.toggleAttribute("data-local", localOnly);
      const close = toolbar.querySelector("[data-action='close']");
      close.title = localOnly ? "Close local toolbar" : "Hide toolbar and stop sharing";
      close.setAttribute("aria-label", close.title);
      if (localOnly) {
        state.bridgeConnected = false;
        setFeedbackPanel(false);
        clearTimeout(publishTimer);
      }
    }
    if (restoreOwner) clearViewportBoundState();
    state.enabled = Boolean(enabled);
    touchPan = null;
    state.sequence += 1;
    if (state.enabled) {
      host.style.display = "block";
      if (!overlayIsVisible()) {
        state.enabled = false;
        throw new Error("The page removed or hid Vibink. Reload the page before reopening it.");
      }
      const registration = state.localOnly ? { ok: true, active: true, activationEpoch: Date.now() } : await send({
        type: "VIBINK_STATE_CHANGED",
        pageInstanceId: state.pageInstanceId,
        enabled: true,
        restoreOwner,
      });
      if (!registration.ok) {
        state.enabled = false;
        host.style.display = "none";
        throw new Error(registration.error || "Vibink could not activate this page.");
      }
      if (registration.active === false) {
        state.enabled = false;
        host.style.display = "none";
        return { ok: true, enabled: false, ignored: true };
      }
      const activationEpoch = Number(registration.activationEpoch);
      if (!Number.isSafeInteger(activationEpoch) || activationEpoch < 1) {
        state.enabled = false;
        host.style.display = "none";
        throw new Error("Vibink could not establish a safe page activation.");
      }
      state.activationEpoch = activationEpoch;
      if (!state.enabled) {
        await unregisterPageActivation();
        return { ok: true, enabled: false };
      }
      if (!overlayIsVisible()) {
        await applyEnabled(false);
        throw new Error("The page removed or hid Vibink. Reload the page before reopening it.");
      }
      overlayIntegrityFailures = 0;
      lastViewportFingerprint = viewportFingerprint();
      pendingViewportInvalidation = false;
      syncControlZoom();
      resizeCanvas();
      updateToolUi();
      void videoControls.refresh();
      if (state.localOnly) {
        showToast("Local toolbar. Annotate or record without sharing.");
        return { ok: true, enabled: true, localOnly: true };
      }
      await viewportControls?.refresh();
      await walkthrough?.start();
      schedulePublish();
      void pollFeedback();
      showToast(walkthrough?.summary() ? "Toolbar open. View sharing is on." : "Toolbar open. Reconnecting to your agent.");
    } else {
      cancelEraserHold(); resetEraserMeter();
      leavePenSurface();
      videoControls.hide();
      walkthrough?.stop();
      clearTimeout(feedbackPollTimer);
      stopDiagnostics("");
      clearViewportBoundState();
      render();
      host.style.display = "none";
      await unregisterPageActivation();
    }
    return { ok: true, enabled: state.enabled };
  }

  function setEnabled(enabled) {
    return queueStateChange(() => applyEnabled(enabled));
  }

  function toggle(localOnly = false) {
    return queueStateChange(async () => {
      if (localOnly && state.enabled) {
        if (!state.localOnly) throw new Error("Close the shared toolbar first.");
        return { ok: true, enabled: true, localOnly: true };
      }
      // An explicit Connect starts clean. Never publish earlier local marks.
      if (state.enabled && state.localOnly) await applyEnabled(false);
      return applyEnabled(!state.enabled, null, localOnly);
    });
  }

  function restoreFromBackground(message) {
    return queueStateChange(() => {
      if (state.enabled && !sameOwner(
        { pageInstanceId: state.pageInstanceId, activationEpoch: state.activationEpoch }, message.owner,
      )) return { ok: true, enabled: true, ignored: true };
      return applyEnabled(true, message.owner);
    });
  }

  function disableFromBackground(message) {
    return queueStateChange(() => {
      if (!sameOwner(
        { pageInstanceId: state.pageInstanceId, activationEpoch: state.activationEpoch },
        { pageInstanceId: message.pageInstanceId, activationEpoch: message.activationEpoch },
      )) {
        return { ok: true, enabled: state.enabled, ignored: true };
      }
      return applyEnabled(false);
    });
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "VIBINK_VIDEO_DONE") { videoControls.done(message.notice); return false; }
    if(message?.type==="VIBINK_VIEWPORT_CHANGED") {sendResponse(viewportControls?.changed(message) || {ok:true});return false;}
    if (message?.type === "VIBINK_CHECK_LOCAL") {
      sendResponse({ active: state.enabled && state.localOnly && sameOwner(state, message) });
      return false;
    }
    const action = message?.type === "VIBINK_TOGGLE"
      ? toggle(message.localOnly === true)
      : message?.type === "VIBINK_RESTORE"
        ? restoreFromBackground(message)
      : message?.type === "VIBINK_DISABLE"
        ? disableFromBackground(message)
        : null;
    if (!action) return false;
    Promise.resolve(action)
      .then((result) => sendResponse(result))
      .catch((error) => sendResponse({ ok: false, error: String(error?.message || error) }));
    return true;
  });

  function eventTargetsEditableControl(event) {
    const editable = (node) => (
      node instanceof Element
      && (
        node.matches("input, textarea, select, [role='textbox']")
        || node.isContentEditable
      )
    );
    // Window-level composedPath hides descendants of this closed shadow root.
    // Check its focused input directly so tool shortcuts cannot eat note text.
    return editable(shadow.activeElement) || event.composedPath().some(editable);
  }

  function overlayIsVisible() {
    if (!host.isConnected || host.hidden) return false;
    const computed = getComputedStyle(host);
    const opacity = Number.parseFloat(computed.opacity);
    const rect = host.getBoundingClientRect();
    return computed.display !== "none"
      && computed.visibility !== "hidden"
      && computed.visibility !== "collapse"
      && computed.contentVisibility !== "hidden"
      && (!Number.isFinite(opacity) || opacity > 0)
      && rect.width > 0
      && rect.height > 0;
  }

  let overlayCheckQueued = false;
  let overlayShutdownPending = false;

  function scheduleOverlayIntegrityCheck() {
    if (!state.enabled || overlayCheckQueued || overlayShutdownPending || drawingPointerId !== null) return;
    overlayCheckQueued = true;
    enqueueMicrotask(() => {
      overlayCheckQueued = false;
      if (!state.enabled || overlayShutdownPending || drawingPointerId !== null) return;
      if (!host.isConnected && document.documentElement?.isConnected) {
        // Development DOM replacement can remove the host without an owner
        // close. Restore the enabled toolbar, but invalidate old geometry.
        document.documentElement.append(host);
        advanceContext({ preserveSelection: true });
        resizeCanvas();
        schedulePublish();
      }
      if (overlayIsVisible()) {
        overlayIntegrityFailures = 0;
        return;
      }
      overlayIntegrityFailures += 1;
      if (overlayIntegrityFailures < 2) return;
      overlayShutdownPending = true;
      overlayIntegrityFailures = 0;
      void setEnabled(false)
        .finally(() => { overlayShutdownPending = false; });
    });
  }

  const overlayObserver = new MutationObserver((records) => {
    if (!host.isConnected || records.some((record) => record.target === host)) {
      scheduleOverlayIntegrityCheck();
    }
  });
  overlayObserver.observe(document, {
    childList: true,
    subtree: true,
  });
  overlayObserver.observe(host, {
    attributes: true,
    attributeFilter: ["class", "hidden", "style"],
  });

  function isDocumentScroller(target) {
    return target === window
      || target === document
      || target === document.documentElement
      || target === document.body;
  }

  let scrollFrame = null, innerScrolled = false;
  function handleCapturedScroll(event) {
    if (!state.enabled || eventFromOverlayChrome(event)) return;
    if (drawingPointerId !== null) {
      pendingViewportInvalidation = true;
      return;
    }
    innerScrolled ||= !isDocumentScroller(event.target);
    if (scrollFrame !== null) return;
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = null;
      const nested = innerScrolled;
      innerScrolled = false;
      if (!state.enabled) return;
      if (drawingPointerId !== null) { pendingViewportInvalidation = true; return; }
      if (!nested) return requestViewportInvalidation();
      lastViewportFingerprint = viewportFingerprint();
      advanceContext({ preserveSelection: true, preserveInk: true });
      schedulePublish();
    });
  }

  function handleViewportResize() {
    syncControlZoom();
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(innerWidth * ratio) || canvas.height !== Math.round(innerHeight * ratio)
        || canvas.style.width !== innerWidth + "px") resizeCanvas();
    requestViewportInvalidation();
  }
  window.addEventListener("resize", handleViewportResize, { passive: true });
  window.addEventListener("scroll", handleCapturedScroll, { capture: true, passive: true });
  document.addEventListener("scroll", handleCapturedScroll, { capture: true, passive: true });
  visualViewport?.addEventListener("resize", handleViewportResize, { passive: true });
  visualViewport?.addEventListener("scroll", () => {
    syncControlZoom();
    requestViewportInvalidation();
  }, { passive: true });
  const handleNavigationChange = () => {
    const revision = state.contextRevision;
    refreshNavigationContext();
    if (state.enabled && state.contextRevision !== revision) schedulePublish();
  };
  window.addEventListener("hashchange", handleNavigationChange, { passive: true });
  window.addEventListener("popstate", handleNavigationChange, { passive: true });
  window.addEventListener("keyup", event => {
    if (!event.isTrusted) return;
    if (holdingKey && event.key.toLowerCase() === holdingKey) cancelEraserHold();
    if (event.key !== "Shift") return;
    shiftSelectionActive = false; syncCanvasHitTesting();
  }, true);
  window.addEventListener("keydown", (event) => {
    if (!event.isTrusted || !state.enabled) return;
    if (event.isComposing) return;
    if (holdingKey && event.key.toLowerCase() !== holdingKey) cancelEraserHold();
    if (!eventTargetsEditableControl(event) && videoControls.shortcut(event)) {
      event.preventDefault(); event.stopImmediatePropagation(); return;
    }
    if (event.key === "Escape" && copyPreview?.isOpen()) {
      event.preventDefault(); event.stopImmediatePropagation(); copyPreview.reset({notify:true}); return;
    }
    if (event.key === "Shift") {
      shiftSelectionActive = !event.ctrlKey && !event.metaKey && !event.altKey && !eventTargetsEditableControl(event);
      if (shiftSelectionActive && isInkTool(state.draft?.type) && !state.draft.straight) {
        const { points } = state.draft;
        straightStroke(state.draft, points[points.length - 1]);
        queueStrokeRender();
      }
      syncCanvasHitTesting();
    }
    if (event.key === "Escape" && !shapePanel.hidden) {
      event.preventDefault(); event.stopImmediatePropagation();
      setShapePanel(false); shapeButton.focus(); return;
    }
    if (event.key === "Escape" && !selectPanel.hidden) {
      event.preventDefault(); event.stopImmediatePropagation(); setSelectPanel(false);selectButton.focus();return;
    }
    if (event.key === "Escape" && !colorPanel.hidden) {
      event.preventDefault(); event.stopImmediatePropagation();
      setColorPanel(false); colorButton.focus(); return;
    }
    if (event.key === "Escape" && !textEditor.hidden) { closeTextEditor(false); event.preventDefault(); return; }
    if (event.key === "Escape" && textEditor.hidden) {
      if (captureControls.dragging) { event.preventDefault(); event.stopImmediatePropagation(); captureControls.cancel(); return; }
      if (eventTargetsEditableControl(event)) return;
      event.preventDefault(); event.stopImmediatePropagation();
      if (state.draft || drawingPointerId !== null) { cancelActivePointerGesture(); return; }
      if (selectedAnnotationIds.size || state.selectedTarget || state.areaSelection) {
        selectedAnnotationIds.clear(); clearSelectionHover(); cancelCssDraft();
        state.selectedElement=null; state.selectedTarget=null; state.areaSelection=null; selectionTracker.clear();
        state.sequence++; render(); void publishState(true); return;
      }
      cancelActivePointerGesture("hand"); return;
    }
    if (eventTargetsEditableControl(event)) return;
    if (selectedAnnotationIds.size && ["Delete", "Backspace"].includes(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault(); event.stopImmediatePropagation(); deleteSelectedAnnotation(); return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
      if (event.shiftKey) {
        if (!state.redo.length) return;
        event.preventDefault();
        redo();
        return;
      }
      if (!state.history.length) return;
      event.preventDefault();
      undo();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") {
      if (!state.redo.length) return;
      event.preventDefault();
      redo();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (coloredTool(state.tool) && !state.draft) {
      const direction = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
      const delta = { "+": 1, "=": 1, "-": -1 }[event.key];
      if (direction || (delta && Object.hasOwn(WIDTH_DEFAULTS, colorTool))) {
        event.preventDefault(); event.stopImmediatePropagation();
        if (direction) {
          const colors = Array.from(colorPanel.querySelectorAll("[data-annotation-color]"), b => b.dataset.annotationColor);
          const i = colors.indexOf(state.color);
          applyAnnotationColor(colors[i < 0 ? (direction > 0 ? 0 : colors.length - 1) : (i + direction + colors.length) % colors.length]);
        } else changeThickness(toolWidths[colorTool] + delta);
        if (colorPanel.hidden) setColorPanel(true);
        return;
      }
    }
    const key = event.key.toLowerCase();
    const tool = TOOL_SHORTCUTS.get(event.shiftKey ? "shift+" + key : key);
    if (!tool || state.draft) return;
    event.preventDefault(); event.stopImmediatePropagation();
    if (event.repeat) return;
    if (tool === state.tool && coloredTool(tool)) {
      setShapePanel(false);
      setColorPanel(colorPanel.hidden);
      return;
    }
    selectOverlayTool(tool);
    if (tool === "eraser") beginEraserHold(key);
  }, true);

  copyPreview = globalThis.__VIBINK_COPY__?.create({ shadow, redact, uuid:randomUuid, showToast,
    onSelectElement:element=>{ cancelCssDraft(); state.selectedElement=element; selectionTracker.select(element); state.selectedTarget=describeElement(element); state.areaSelection=null; },
    onChange:()=>{refreshSelectedTarget();state.sequence++;void publishState(true);},
    onRequest:async()=>await startVisualRequest() ? state.request?.requestId : null,
  });
  walkthrough = globalThis.__VIBINK_WALKTHROUGH__?.create({ state, toolbar, areaActions, selectionHover, resizeHandles, send, pageState, publishState, iconSvg,
    captureView: (rect, matches) => captureControls.capture(rect, matches),
    clearMarks: () => { state.contextRevision++; state.sequence++; clearViewportBoundState(); state.request = null; render(); }, selectTool: selectOverlayTool, showToast, isEditable: eventTargetsEditableControl });

  globalThis.__VIBINK__ = {
    toggle,
    disable: () => setEnabled(false),
    getPerformance: () => localMetrics.snapshot(),
  };

  void chrome.storage.local.get(STORAGE_POSITION).then((stored) => {
    const position = stored[STORAGE_POSITION];
    if (!position) return;
    toolbar.style.left = Math.max(4, Math.min(window.innerWidth - 80, Number(position.left) || 4)) + "px";
    toolbar.style.top = Math.max(4, Math.min(window.innerHeight - 40, Number(position.top) || 4)) + "px";
    toolbar.style.right = "auto";
  });

  updateToolUi();
  viewportControls = globalThis.__VIBINK_VIEWPORT__?.create({toolbar,state,send,showToast,invalidate:(revision = state.contextRevision)=>{
    if (revision === state.contextRevision) {
      lastViewportFingerprint = viewportFingerprint();
      advanceContext();
      schedulePublish();
    }
    const rect=controlRect(toolbar);
    if(rect.right>innerWidth || rect.bottom>innerHeight || rect.left<0 || rect.top<0) {
      toolbar.style.left=Math.max(4,Math.min(innerWidth-toolbar.offsetWidth-4,rect.left))+"px";
      toolbar.style.top=Math.max(4,Math.min(innerHeight-toolbar.offsetHeight-4,rect.top))+"px";
      toolbar.style.right="auto";
    }
  }});
  resizeCanvas();
  setInterval(() => {
    scheduleOverlayIntegrityCheck();
  }, 900);
  setInterval(handleNavigationChange, 250);
  setInterval(() => {
    if (!state.enabled || state.localOnly) return;
    if (walkthrough && !walkthrough.summary()) void walkthrough.start();
    else void publishState();
  }, 4000);
  setInterval(() => {
    if (!state.enabled || (!state.selectedTarget && !state.areaSelection && !selectedAnnotationIds.size && !state.pendingSelectionInvalidation)) return;
    if (drawingPointerId !== null) return;
    if (!reducedMotionQuery?.matches) selectionDashOffset = (selectionDashOffset - 1) % 20;
    const previous = state.selectedTarget?.rect;
    if (previous || state.pendingSelectionInvalidation) refreshSelectedTarget();
    if (state.pendingSelectionInvalidation
      || (previous && JSON.stringify(previous) !== JSON.stringify(state.selectedTarget?.rect) && !state.cssDraft && !copyPreview?.isOpen())) {
      const selectionLost = !state.selectedTarget;
      advanceContext({ preserveSelection: true, preserveInk: true });
      if (selectionLost) showToast("The selected component changed. Please select it again.");
      schedulePublish();
    } else if (!reducedMotionQuery?.matches && !document.hidden) {
      repaintOutlines(true);
    }
  }, 120);
})();
