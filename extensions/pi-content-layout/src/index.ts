import {
  AssistantMessageComponent,
  CustomEditor,
  type ExtensionAPI,
  type ExtensionUIContext,
  type KeybindingsManager,
  type MessageRenderer,
  type Theme,
  UserMessageComponent,
} from "@earendil-works/pi-coding-agent";
import {
  type EditorComponent,
  type EditorTheme,
  Loader,
  stripTerminalSequences,
  Text,
  TruncatedText,
  truncateToWidth,
  type TUI,
  visibleWidth,
} from "@earendil-works/pi-tui";
import {
  type ChatContainerHook,
  chatContainerHooks,
  runChatContainerHooks,
} from "./container-hooks.ts";
import {
  interceptIntercomMessages,
  renderIntercomMessage,
} from "./intercom-message.ts";
import {
  contentInset,
  insetLines,
  PROMPT_RAIL,
  maskedPromptLines,
  renderSubmittedUserLines,
  type RenderColors,
  type RenderMemo,
  submittedPromptContentWidth,
} from "./render.ts";

const ASSISTANT_RENDER_PATCH = Symbol.for(
  "kg.pi.contentLayout.assistantRender.v1",
);
const USER_RENDER_PATCH = Symbol.for("kg.pi.contentLayout.userRender.v1");
const SYSTEM_CONTAINER_RENDER_PATCH = Symbol.for(
  "kg.pi.contentLayout.systemContainerRender.v1",
);
const STATUS_LOADER_RENDER_PATCH = Symbol.for(
  "kg.pi.contentLayout.statusLoaderRender.v1",
);
const STEERING_MESSAGE_RENDER_PATCH = Symbol.for(
  "kg.pi.contentLayout.steeringMessageRender.v1",
);

type EditorFactory = (
  tui: TUI,
  theme: EditorTheme,
  keybindings: KeybindingsManager,
) => EditorComponent;

type EditorRegistration = {
  factory: EditorFactory;
  previous: EditorFactory | undefined;
  boundUi?: ExtensionUIContext;
};

type ThemeGetter = () => Theme | undefined;

type RenderRow = {
  render(width: number): string[];
};

type ContainerRow = RenderRow & {
  children?: unknown[];
};

type NativeTextRow = RenderRow & {
  text?: string;
  paddingX?: number;
  paddingY?: number;
  customBgFn?: unknown;
};

type LoaderRow = RenderRow & {
  kind?: unknown;
  paddingX?: unknown;
};

type RenderPatchState = {
  originalRender: (this: RenderRow, width: number) => string[];
  patchedRender: (this: RenderRow, width: number) => string[];
  owners: Map<object, ThemeGetter>;
  cache: WeakMap<object, RenderCacheEntry>;
};

type RenderCacheEntry = {
  width: number;
  src: string[];
  colors: RenderColors | undefined;
  lines: string[];
};

// ==================================================================
// Render memoization — PLEASE DO NOT REMOVE OR "SIMPLIFY" THIS CACHE.
// ==================================================================
//
// Pi's TUI re-renders the ENTIRE transcript on every keystroke (the frame
// walk is O(session) in pi-tui 0.84.x; upstream viewport-windowing work is
// not merged yet). Components normally stay fast because leaf components
// reuse cached line strings until their content changes. This package,
// however, decorates message lines AFTER rendering — building brand-new
// strings (insets, rails, backgrounds) for every line of every message on
// every frame. Measured on a ~1,000-message session that cost ~90 ms per
// keystroke and made the input box visibly lag as sessions grew.
//
// The cache below makes decoration cost O(changed messages) instead of
// O(all messages): decorators reuse output at the same width when the
// freshly rendered source strings are unchanged. Submitted prompts also
// compare their resolved shell colors, which may change independently of
// the source strings. No explicit invalidate wiring is needed.
//
// If typing ever gets slow again in long sessions, suspect this cache first.
// ==================================================================

type RenderDecorator = (
  original: RenderPatchState["originalRender"],
  row: RenderRow,
  width: number,
  theme: Theme,
  memo: RenderMemo,
) => string[];

type PatchableRenderPrototype = RenderRow &
  Record<symbol, RenderPatchState | undefined>;

function currentTheme(state: RenderPatchState): Theme | undefined {
  return [...state.owners.values()].at(-1)?.();
}

function installRenderPatch(
  prototype: PatchableRenderPrototype,
  key: symbol,
  owner: object,
  getTheme: ThemeGetter,
  decorate: RenderDecorator,
): RenderPatchState | undefined {
  try {
    const existing = prototype[key];
    if (existing) {
      existing.owners.set(owner, getTheme);
      return existing;
    }
    if (typeof prototype.render !== "function") return undefined;

    const state = {} as RenderPatchState;
    state.originalRender = prototype.render;
    state.owners = new Map([[owner, getTheme]]);
    state.cache = new WeakMap();
    state.patchedRender = function renderWithContentLayout(
      this: RenderRow,
      width: number,
    ): string[] {
      const theme = currentTheme(state);
      if (!theme) return state.originalRender.call(this, width);
      // See the memoization block above RenderMemo: decorators get a memo
      // bound to this row + width so unchanged rows skip string building.
      const entry = state.cache.get(this);
      const memo: RenderMemo = {
        hit: (src, colors) => {
          if (!entry || entry.width !== width) return undefined;
          const prev = entry.src;
          if (prev.length !== src.length) return undefined;
          for (let i = 0; i < src.length; i++) {
            if (prev[i] !== src[i]) return undefined;
          }
          if (
            entry.colors?.rail !== colors?.rail ||
            entry.colors?.surfaceBg !== colors?.surfaceBg ||
            entry.colors?.mark !== colors?.mark ||
            entry.colors?.detail !== colors?.detail
          ) {
            return undefined;
          }
          return entry.lines;
        },
        store: (src, out, colors) => {
          state.cache.set(this, { width, src, lines: out, colors });
        },
      };
      try {
        return decorate(state.originalRender, this, width, theme, memo);
      } catch {
        return state.originalRender.call(this, width);
      }
    };

    prototype.render = state.patchedRender;
    Object.defineProperty(prototype, key, {
      configurable: true,
      value: state,
    });
    return state;
  } catch {
    return undefined;
  }
}

function uninstallRenderPatch(
  prototype: PatchableRenderPrototype,
  key: symbol,
  owner: object,
  state: RenderPatchState | undefined,
): void {
  if (!state || prototype[key] !== state) return;
  state.owners.delete(owner);
  if (state.owners.size > 0) return;

  if (prototype.render === state.patchedRender) {
    prototype.render = state.originalRender;
  }
  delete prototype[key];
}

function assistantDecorator(
  original: RenderPatchState["originalRender"],
  row: RenderRow,
  width: number,
  _theme: Theme,
  memo: RenderMemo,
): string[] {
  const nativeInset = Math.max(
    0,
    Number((row as RenderRow & { outputPad?: number }).outputPad) || 0,
  );
  const inset = Math.max(0, contentInset(width) - nativeInset);
  if (inset === 0) return original.call(row, width);
  const lines = original.call(row, Math.max(1, width - inset * 2));
  const cached = memo.hit(lines);
  if (cached) return cached;
  const decorated = insetLines(lines, width, inset);
  memo.store(lines, decorated);
  return decorated;
}

function isChatMessageChild(child: unknown): boolean {
  return (
    child instanceof AssistantMessageComponent ||
    child instanceof UserMessageComponent
  );
}

function isSystemTextChild(child: unknown): child is NativeTextRow {
  if (!child || typeof (child as NativeTextRow).render !== "function")
    return false;
  const text = child as NativeTextRow & { constructor?: { name?: string } };
  return (
    (text.constructor?.name === "Text" ||
      text.constructor?.name === "ThemedText") &&
    typeof text.text === "string" &&
    text.paddingX === 1 &&
    text.paddingY === 0 &&
    text.customBgFn === undefined
  );
}

const knownChatContainers = new WeakSet<object>();
const systemTextPresentations = new WeakMap<
  object,
  { text: string; presentation: NoticePresentation | undefined }
>();
const CACHE_MISS_TEXT =
  /^Cache miss(?: after model switch| after \d+m idle)?: \d+(?:\.\d+)?[kM]? tokens re-billed(?: \(~\$\d+\.\d{2}\))?$/;

// Pi emits warnings and errors as bare "Warning: …" / "Error: …" rows. They
// render as a glyph on the content edge (the column tool rails use) with the
// message hanging after it: `!` for warnings, `✗` for errors.
const WARNING_GLYPH = "!";
const ERROR_GLYPH = "✗";

type NoticePresentation = { glyph: string; color: string; body: Text };

function noticePresentation(
  text: string,
  paddingX: number,
  paddingY: number,
): NoticePresentation | undefined {
  const plain = stripTerminalSequences(text);
  let glyph: string;
  let body: string;
  if (CACHE_MISS_TEXT.test(plain)) {
    glyph = WARNING_GLYPH;
    body = text.replace("(~$", "($");
  } else if (plain.startsWith("Warning: ")) {
    glyph = WARNING_GLYPH;
    body = text.replace("Warning: ", "");
  } else if (plain.startsWith("Error: ")) {
    glyph = ERROR_GLYPH;
    body = text.replace("Error: ", "");
  } else {
    return undefined;
  }
  const color = /^(?:\x1b\[[0-9;]*m)*/.exec(text)?.[0] ?? "";
  return { glyph, color, body: new Text(body, paddingX + 2, paddingY) };
}

function renderNotice(notice: NoticePresentation, width: number): string[] {
  // Text caches and returns its own array; copy before editing a line.
  const lines = [...notice.body.render(width)];
  const first = lines.findIndex((line) => stripTerminalSequences(line).trim());
  if (first < 0) return lines;
  const line = lines[first]!;
  const lead = line.length - line.trimStart().length;
  // Swap the two hanging-indent columns before the message for the glyph.
  lines[first] =
    line.slice(0, Math.max(0, lead - 2)) +
    `${notice.color}${notice.glyph}\x1b[39m ` +
    line.slice(lead);
  return lines;
}

// Keep one hook in its original position until the last TUI owner leaves.
const systemTextHookOwners = new Set<object>();
let systemTextHookActive = 0;

// Embedded status indicators call Loader.render() from inside the editor border.
let embeddedStatusRenderDepth = 0;

// The system-text inset decorates matching Text instances in place instead of
// intercepting the container's child list. Other whole-container wrappers
// (pi-tool-call-markers' grouping) run the shared hooks without delegating to
// this package's wrapper, and instance-level decoration is the only shape
// that composes in both load orders.
function systemTextHook(
  container: object,
  children: unknown[],
  width: number,
): (() => void) | undefined {
  if (systemTextHookActive > 0) {
    // A nested wrapper invoked the hooks for the same render pass; the
    // outermost call already decorated these children.
    systemTextHookActive += 1;
    return () => {
      systemTextHookActive -= 1;
    };
  }
  if (children.some(isChatMessageChild)) knownChatContainers.add(container);
  if (!knownChatContainers.has(container)) return undefined;

  const targetInset = contentInset(width);
  const restores: Array<() => void> = [];
  const substitute = (child: unknown) => {
    if (!isSystemTextChild(child)) return;
    const extraInset = Math.max(0, targetInset - (child.paddingX ?? 0));
    const ownRender = Object.getOwnPropertyDescriptor(child, "render");
    const originalRender = child.render;
    child.render = (childWidth: number): string[] => {
      const innerWidth = Math.max(1, childWidth - extraInset * 2);
      // ThemedText builds its source lazily and refreshes it on theme changes.
      const lines = originalRender.call(child, innerWidth);
      const text = child.text ?? "";
      let cached = systemTextPresentations.get(child);
      if (!cached || cached.text !== text) {
        cached = {
          text,
          presentation: noticePresentation(
            text,
            child.paddingX ?? 0,
            child.paddingY ?? 0,
          ),
        };
        systemTextPresentations.set(child, cached);
      }
      return insetLines(
        cached.presentation
          ? renderNotice(cached.presentation, innerWidth)
          : lines,
        childWidth,
        extraInset,
      );
    };
    restores.push(() => {
      if (ownRender) Object.defineProperty(child, "render", ownRender);
      else delete (child as Partial<NativeTextRow>).render;
    });
  };
  const restoreRenderers = () => {
    for (const restore of restores.reverse()) restore();
  };

  try {
    for (const child of children) substitute(child);
  } catch (error) {
    // The shared runner can restore the child list, but not instance renderers.
    restoreRenderers();
    throw error;
  }
  if (restores.length === 0) return undefined;
  systemTextHookActive = 1;
  return () => {
    systemTextHookActive = 0;
    restoreRenderers();
  };
}

// Status indicators (Working/Retry/Compaction/BranchSummary) sit in a
// sibling container that the chat-child hooks never see, so they need their
// own inset to line up with the chat content. StatusIndicator marks Loader
// subclasses with a `kind`; bare Loaders inside tool boxes keep native
// layout.
function statusLoaderDecorator(
  original: RenderPatchState["originalRender"],
  row: RenderRow,
  width: number,
): string[] {
  if (
    embeddedStatusRenderDepth > 0 ||
    typeof (row as LoaderRow).kind !== "string"
  ) {
    return original.call(row, width);
  }
  const nativeInset = Math.max(0, Number((row as LoaderRow).paddingX) || 0);
  const inset = Math.max(0, contentInset(width) - nativeInset);
  if (inset === 0) return original.call(row, width);
  const lines = original.call(row, Math.max(1, width - inset * 2));
  return insetLines(lines, width, inset);
}

function themeColorAnsi(theme: Theme, color: string): string | undefined {
  try {
    return (theme.getFgAnsi as (color: string) => string).call(theme, color);
  } catch {
    return undefined;
  }
}

// Pi renders queued steering previews as TruncatedText rows in dim. The
// optional color token is extension-defined; absent themes keep native dim.
function steeringMessageDecorator(
  original: RenderPatchState["originalRender"],
  row: RenderRow,
  width: number,
  theme: Theme,
  _memo: RenderMemo,
): string[] {
  const textRow = row as NativeTextRow;
  const text = textRow.text;
  const dimAnsi = themeColorAnsi(theme, "dim");
  const reset = "\x1b[39m";
  if (
    typeof text !== "string" ||
    !dimAnsi ||
    !text.startsWith(dimAnsi) ||
    !text.endsWith(reset) ||
    !text.slice(dimAnsi.length, -reset.length).startsWith("Steering: ")
  ) {
    return original.call(row, width);
  }

  const colorAnsi = themeColorAnsi(theme, "steeringMessage") ?? dimAnsi;
  const message = text.slice(dimAnsi.length, -reset.length);
  // Let TruncatedText handle ANSI-aware truncation, then restore its native
  // source text so the style never leaks into a later render.
  textRow.text = `${colorAnsi}${message}${reset}`;
  try {
    return original.call(row, width);
  } finally {
    textRow.text = text;
  }
}

function systemContainerDecorator(
  original: RenderPatchState["originalRender"],
  row: RenderRow,
  width: number,
  _theme: Theme,
  memo: RenderMemo,
): string[] {
  const restore = runChatContainerHooks(
    row,
    (row as ContainerRow).children,
    width,
  );
  try {
    const lines = original.call(row, width);
    // Decoration happens inside the children during the original call, so
    // the decorated output IS the source output; cache it the same way so
    // downstream containers reuse the array instead of re-concatenating.
    const cached = memo.hit(lines);
    if (cached) return cached;
    memo.store(lines, lines);
    return lines;
  } finally {
    restore();
  }
}

// pi-neuralyzer publishes which submitted prompts went out masked: `masked` maps
// the prompt text Pi renders to the text the provider received, and `expanded`
// holds prompts opened by a click. This package draws the mark in the prompt
// shell's corner and, when opened or under Pi's expand toggle (ctrl+o), the
// masked text inside the shell. It claims `layout` so Neuralyzer drops its own
// fallback line under the prompt.
type PromptMarks = {
  version: 1;
  masked: Map<string, string>;
  expanded: Set<string>;
  layout?: string;
};
const PROMPT_MARKS = Symbol.for("@pi-kaush/pi-neuralyzer/prompt-marks.v1");
const MARK_GLYPH = "🛡\uFE0E"; // text presentation, so the dim color applies
const USER_MOUSE_PATCH = Symbol.for("kg.pi.contentLayout.userMouse.v1");

function promptMarks(): PromptMarks {
  const runtime = globalThis as typeof globalThis & {
    [PROMPT_MARKS]?: PromptMarks;
  };
  return (runtime[PROMPT_MARKS] ??= {
    version: 1,
    masked: new Map(),
    expanded: new Set(),
  });
}

function maskedPrompt(
  row: unknown,
): { text: string; masked: string } | undefined {
  const marks = promptMarks();
  const text = (row as { text?: unknown }).text;
  if (marks.version !== 1 || typeof text !== "string") return undefined;
  const masked = marks.masked.get(text);
  return masked === undefined ? undefined : { text, masked };
}

let toolsExpanded: () => boolean = () => false;

function userDecorator(
  original: RenderPatchState["originalRender"],
  row: RenderRow,
  width: number,
  theme: Theme,
  memo: RenderMemo,
): string[] {
  const inset = contentInset(width);
  const bodyWidth = width - inset * 2 - visibleWidth(PROMPT_RAIL);
  if (inset === 0 || bodyWidth < 1) return original.call(row, width);
  // Reserve the shell's one left and two right padding columns before wrapping.
  const wrapWidth = submittedPromptContentWidth(bodyWidth);
  const lines = original.call(row, wrapWidth);
  // Pi can emit native padding beyond its wrap width. In a one-cell body,
  // even the shell's own left padding leaves no room for the native text.
  const textWidth = Math.min(wrapWidth, bodyWidth - 1);
  if (
    !lines.some((line) =>
      stripTerminalSequences(truncateToWidth(line, textWidth, "")).trim(),
    ) &&
    lines.some((line) => stripTerminalSequences(line).trim())
  ) {
    return original.call(row, width);
  }
  const prompt = maskedPrompt(row);
  const open =
    prompt !== undefined &&
    (toolsExpanded() || promptMarks().expanded.has(prompt.text));
  return renderSubmittedUserLines(
    lines,
    width,
    theme,
    inset,
    memo,
    prompt ? theme.fg("dim", MARK_GLYPH) : undefined,
    open ? maskedPromptLines(prompt.masked, bodyWidth, theme) : undefined,
  );
}

type MousePrototype = {
  handleMouse?: ((event: unknown) => unknown) | undefined;
  [USER_MOUSE_PATCH]?: {
    original: ((event: unknown) => unknown) | undefined;
    own: boolean;
  };
};

// A left click on a masked prompt opens or closes its masked text.
function installUserMousePatch(prototype: MousePrototype): void {
  if (prototype[USER_MOUSE_PATCH]) return;
  const own = Object.prototype.hasOwnProperty.call(prototype, "handleMouse");
  const original = prototype.handleMouse;
  prototype[USER_MOUSE_PATCH] = { original, own };
  prototype.handleMouse = function handleMouseWithMaskedPrompt(
    this: unknown,
    event: unknown,
  ): unknown {
    const mouse = event as { type?: unknown; button?: unknown };
    const prompt =
      mouse?.type === "click" && mouse.button === "left"
        ? maskedPrompt(this)
        : undefined;
    if (prompt) {
      const { expanded } = promptMarks();
      if (!expanded.delete(prompt.text)) expanded.add(prompt.text);
      return { handled: true };
    }
    return original?.call(this, event);
  };
}

function uninstallUserMousePatch(prototype: MousePrototype): void {
  const patch = prototype[USER_MOUSE_PATCH];
  if (!patch) return;
  if (patch.own) prototype.handleMouse = patch.original;
  else delete prototype.handleMouse;
  delete prototype[USER_MOUSE_PATCH];
}

function supportsEmbeddedWorkingStatus(editor: EditorComponent): boolean {
  const candidate = editor as EditorComponent & {
    embedWorkingStatus?: unknown;
    setWorkingStatusIndicator?: unknown;
  };
  return (
    candidate.embedWorkingStatus === true &&
    typeof candidate.setWorkingStatusIndicator === "function"
  );
}

function decorateEditor(editor: EditorComponent): EditorComponent {
  const embedsWorkingStatus = supportsEmbeddedWorkingStatus(editor);

  return new Proxy(editor, {
    get(component, property) {
      if (property === "render") {
        return (width: number) => {
          if (!embedsWorkingStatus) return component.render(width);
          embeddedStatusRenderDepth += 1;
          try {
            return component.render(width);
          } finally {
            embeddedStatusRenderDepth -= 1;
          }
        };
      }
      const value = Reflect.get(component, property, component) as unknown;
      return typeof value === "function" ? value.bind(component) : value;
    },
    set(component, property, value) {
      return Reflect.set(component, property, value, component);
    },
  });
}
// Pi resolves custom message renderers in extension load order (first
// registration wins), so this registration only wins when this package loads
// before pi-intercom; the intercomMessageHook installed below covers the
// order where pi-intercom wins. Without pi-intercom installed both are inert.
const renderIntercom: MessageRenderer = (message, options, theme) =>
  renderIntercomMessage(message.details, options.expanded, theme);

export default function contentLayout(pi: ExtensionAPI): void {
  pi.registerMessageRenderer("intercom_message", renderIntercom);

  const owner = {};
  let activeTheme: Theme | undefined;
  let assistantPatch: RenderPatchState | undefined;
  let userPatch: RenderPatchState | undefined;
  let systemContainerPatch: RenderPatchState | undefined;
  let statusLoaderPatch: RenderPatchState | undefined;
  let intercomMessageHook: ChatContainerHook | undefined;
  let steeringMessagePatch: RenderPatchState | undefined;
  let editorRegistration: EditorRegistration | undefined;

  const getTheme = () => activeTheme;

  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    promptMarks().layout = "pi-content-layout";
    const ui = ctx.ui;
    toolsExpanded = () => {
      try {
        return ui.getToolsExpanded() === true;
      } catch {
        return false;
      }
    };
    installUserMousePatch(
      UserMessageComponent.prototype as unknown as MousePrototype,
    );
    activeTheme = ui.theme;
    // Overlapping Pi reloads can start the same TUI binding twice.
    const alreadyBound = editorRegistration?.boundUi === ui;

    const assistantPrototype =
      AssistantMessageComponent.prototype as unknown as PatchableRenderPrototype;
    const userPrototype =
      UserMessageComponent.prototype as unknown as PatchableRenderPrototype;
    assistantPatch = installRenderPatch(
      assistantPrototype,
      ASSISTANT_RENDER_PATCH,
      owner,
      getTheme,
      assistantDecorator,
    );
    userPatch = installRenderPatch(
      userPrototype,
      USER_RENDER_PATCH,
      owner,
      getTheme,
      userDecorator,
    );
    const hostContainerPrototype = Object.getPrototypeOf(
      AssistantMessageComponent.prototype,
    ) as PatchableRenderPrototype;
    if (!alreadyBound) {
      intercomMessageHook = (_container, children) =>
        interceptIntercomMessages(children, getTheme(), renderIntercom);
      chatContainerHooks().add(intercomMessageHook);
    }
    systemTextHookOwners.add(owner);
    chatContainerHooks().add(systemTextHook);
    systemContainerPatch = installRenderPatch(
      hostContainerPrototype,
      SYSTEM_CONTAINER_RENDER_PATCH,
      owner,
      getTheme,
      systemContainerDecorator,
    );
    statusLoaderPatch = installRenderPatch(
      Loader.prototype as unknown as PatchableRenderPrototype,
      STATUS_LOADER_RENDER_PATCH,
      owner,
      getTheme,
      statusLoaderDecorator,
    );

    steeringMessagePatch = installRenderPatch(
      TruncatedText.prototype as unknown as PatchableRenderPrototype,
      STEERING_MESSAGE_RENDER_PATCH,
      owner,
      getTheme,
      steeringMessageDecorator,
    );

    if (alreadyBound) return;
    const previous = ui.getEditorComponent() as EditorFactory | undefined;
    const factory: EditorFactory = (tui, editorTheme, keybindings) => {
      const editor = previous
        ? previous(tui, editorTheme, keybindings)
        : new CustomEditor(tui, editorTheme, keybindings);
      return decorateEditor(editor);
    };
    // Pi can publish the factory before calling it; keep the undo even if it throws.
    const registration: EditorRegistration = { factory, previous };
    editorRegistration = registration;
    ui.setEditorComponent(factory);
    registration.boundUi = ui;
  });

  pi.on("session_shutdown", (_event, ctx) => {
    const marks = promptMarks();
    if (marks.layout === "pi-content-layout") delete marks.layout;
    toolsExpanded = () => false;
    uninstallUserMousePatch(
      UserMessageComponent.prototype as unknown as MousePrototype,
    );
    if (intercomMessageHook) {
      chatContainerHooks().delete(intercomMessageHook);
      intercomMessageHook = undefined;
    }
    if (systemTextHookOwners.delete(owner) && systemTextHookOwners.size === 0) {
      chatContainerHooks().delete(systemTextHook);
    }
    if (
      editorRegistration &&
      ctx.ui.getEditorComponent() === editorRegistration.factory
    ) {
      ctx.ui.setEditorComponent(editorRegistration.previous);
    }
    editorRegistration = undefined;

    uninstallRenderPatch(
      AssistantMessageComponent.prototype as unknown as PatchableRenderPrototype,
      ASSISTANT_RENDER_PATCH,
      owner,
      assistantPatch,
    );
    uninstallRenderPatch(
      UserMessageComponent.prototype as unknown as PatchableRenderPrototype,
      USER_RENDER_PATCH,
      owner,
      userPatch,
    );
    uninstallRenderPatch(
      Object.getPrototypeOf(
        AssistantMessageComponent.prototype,
      ) as PatchableRenderPrototype,
      SYSTEM_CONTAINER_RENDER_PATCH,
      owner,
      systemContainerPatch,
    );
    uninstallRenderPatch(
      Loader.prototype as unknown as PatchableRenderPrototype,
      STATUS_LOADER_RENDER_PATCH,
      owner,
      statusLoaderPatch,
    );
    uninstallRenderPatch(
      TruncatedText.prototype as unknown as PatchableRenderPrototype,
      STEERING_MESSAGE_RENDER_PATCH,
      owner,
      steeringMessagePatch,
    );
    assistantPatch = undefined;
    userPatch = undefined;
    systemContainerPatch = undefined;
    statusLoaderPatch = undefined;
    steeringMessagePatch = undefined;
    activeTheme = undefined;
  });
}
