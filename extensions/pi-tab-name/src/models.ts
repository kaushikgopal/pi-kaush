/**
 * The one remote model naming may use: the first usable candidate the user
 * listed under `extensions.pi-tab-name` in profiles.yaml. There is no built-in
 * list, so without that entry nothing leaves the machine.
 */

/** A `profiles.yaml` candidate: `provider/id` plus an optional thinking level. */
export interface ConfiguredModel {
  model: string;
  thinkingLevel?: string;
}

export interface RemoteModel {
  kind: "chat" | "decision";
  provider: string;
  id: string;
  /** The exact `provider/id` the user listed, for Neuralyzer's destination check. */
  configured: string;
  thinkingLevel?: string;
}

/** Splits `provider/id`; model IDs may themselves contain slashes. */
export function parseModelRef(
  ref: string | undefined,
): { provider: string; id: string } | undefined {
  const trimmed = ref?.trim() ?? "";
  const slash = trimmed.indexOf("/");
  if (slash <= 0 || slash === trimmed.length - 1) return undefined;
  return { provider: trimmed.slice(0, slash), id: trimmed.slice(slash + 1) };
}

/**
 * The first configured candidate that is a logged-in chat model or a
 * registered decision model; undefined means name locally.
 */
export function pickRemoteModel(
  configured: readonly ConfiguredModel[],
  isChat: (provider: string, id: string) => boolean,
  isDecision: (provider: string, id: string) => boolean,
): RemoteModel | undefined {
  for (const { model, thinkingLevel } of configured) {
    const ref = parseModelRef(model);
    if (!ref) continue;
    const kind = isChat(ref.provider, ref.id)
      ? "chat"
      : isDecision(ref.provider, ref.id)
        ? "decision"
        : undefined;
    if (kind) {
      return {
        kind,
        ...ref,
        configured: model,
        ...(thinkingLevel ? { thinkingLevel } : {}),
      };
    }
  }
  return undefined;
}
