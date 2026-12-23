import { AcpAccountClient, FALLBACK_EFFORTS, FALLBACK_MODELS } from "./acp-client.js";
import { createMcpToolBridge } from "./mcp-tool-bridge.js";
import { buildPromptBlocks } from "./prompt-serializer.js";

function createAsyncQueue() {
  const values = [];
  const waiters = [];
  let closed = false;

  return {
    push(value) {
      if (closed) return;
      if (waiters.length > 0) {
        waiters.shift()({ done: false, value });
      } else {
        values.push(value);
      }
    },
    close() {
      if (closed) return;
      closed = true;
      while (waiters.length > 0) {
        waiters.shift()({ done: true, value: undefined });
      }
    },
    [Symbol.asyncIterator]() {
      return {
        next() {
          if (values.length > 0) {
            return Promise.resolve({ done: false, value: values.shift() });
          }
          if (closed) {
            return Promise.resolve({ done: true, value: undefined });
          }
          return new Promise((resolve) => waiters.push(resolve));
        },
      };
    },
  };
}

function mapUsage(raw) {
  if (!raw || typeof raw !== "object") return null;
  const inputTokens = Number.isFinite(raw.inputTokens) ? raw.inputTokens : 0;
  const outputTokens = Number.isFinite(raw.outputTokens) ? raw.outputTokens : 0;
  const totalTokens = Number.isFinite(raw.totalTokens) ? raw.totalTokens : inputTokens + outputTokens;
  const cacheRead = Number.isFinite(raw.cachedReadTokens) ? raw.cachedReadTokens : 0;
  const cacheWrite = Number.isFinite(raw.cachedWriteTokens) ? raw.cachedWriteTokens : 0;
  return {
    inputTokens,
    outputTokens,
    totalTokens,
    ...(cacheRead > 0 ? { cacheReadTokens: cacheRead } : {}),
    ...(cacheWrite > 0 ? { cacheWriteTokens: cacheWrite } : {}),
  };
}

function classifyErrorCode(message) {
  if (/Authentication required|\b(?:401|403)\b|not signed in/i.test(message)) return "AUTH";
  if (/quota|usage[\s_-]+limit|exhausted|credits?/i.test(message)) return "QUOTA";
  if (/\b429\b|rate.?limit/i.test(message)) return "RATE_LIMIT";
  if (/timed?\s*out|timeout/i.test(message)) return "TIMEOUT";
  if (/aborted|cancelled|canceled/i.test(message)) return "ABORTED";
  return "AGY_ACP_ERROR";
}

/**
 * Factory creating AgyAcpAdapter bound to DSH's runtime LlmAdapter / LlmError / brandString.
 * Keeping base classes injectable allows zero-dependency standalone testing.
 */
export function createAgyAcpAdapterClass({ LlmAdapter, LlmError, brandString }) {
  return class AgyAcpAdapter extends LlmAdapter {
    constructor({
      accounts,
      agyPath,
      idleTimeoutMs,
      requestTimeoutMs,
      logger,
      onCatalogDiscovered,
      onTurnCompleted,
    }) {
      super();
      this.accounts = new Map();
      this.clients = new Map();
      this.agyPath = agyPath;
      this.idleTimeoutMs = idleTimeoutMs;
      this.requestTimeoutMs = requestTimeoutMs;
      this.logger = logger;
      this.onCatalogDiscovered = onCatalogDiscovered;
      this.onTurnCompleted = onTurnCompleted;

      this.syncAccounts(accounts, { agyPath, idleTimeoutMs, requestTimeoutMs });
    }

    syncAccounts(nextAccounts, runtimeSettings) {
      if (runtimeSettings) {
        if (runtimeSettings.agyPath) this.agyPath = runtimeSettings.agyPath;
        if (Number.isFinite(runtimeSettings.idleTimeoutMs)) this.idleTimeoutMs = runtimeSettings.idleTimeoutMs;
        if (Number.isFinite(runtimeSettings.requestTimeoutMs)) this.requestTimeoutMs = runtimeSettings.requestTimeoutMs;
      }
      const nextMap = new Map();
      for (const account of nextAccounts) {
        if (!account || !account.id || !account.homeDir) continue;
        nextMap.set(account.id, account);
      }

      // Remove clients no longer enabled/present
      for (const [id, client] of this.clients) {
        if (!nextMap.has(id)) {
          client.dispose();
          this.clients.delete(id);
          this.accounts.delete(id);
        }
      }

      // Add or update active clients
      for (const [id, account] of nextMap) {
        this.accounts.set(id, account);
        const existing = this.clients.get(id);
        if (existing) {
          existing.updateAccount(account, runtimeSettings);
        } else {
          this.clients.set(
            id,
            new AcpAccountClient({
              account,
              agyPath: this.agyPath,
              idleTimeoutMs: this.idleTimeoutMs,
              requestTimeoutMs: this.requestTimeoutMs,
              logger: this.logger,
              onCatalogDiscovered: this.onCatalogDiscovered,
              onTurnCompleted: this.onTurnCompleted,
            }),
          );
        }
      }
    }

    getAccountOrThrow(provider) {
      const account = this.accounts.get(provider);
      const client = this.clients.get(provider);
      if (!account || !client) {
        throw new LlmError(`agy-acp adapter does not own provider "${provider}"`, "NO_ADAPTER");
      }
      return { account, client };
    }

    providerInfo(provider) {
      const account = this.accounts.get(provider);
      return {
        id: provider,
        name: account?.displayName || provider,
      };
    }

    listModels(provider) {
      const { client } = this.getAccountOrThrow(provider);
      const catalog = client.getCachedCatalog?.();
      const models = catalog?.models?.length ? catalog.models : FALLBACK_MODELS;
      const tierLabel = catalog?.tier?.name ? ` [${catalog.tier.name}]` : "";
      return Promise.resolve(
        models.map((model) => ({
          provider,
          id: model.id,
          name: model.name,
          description: model.description
            ? `${model.description}${tierLabel}`
            : `Google Antigravity ACP${tierLabel}`,
          inputModalities: ["text", "image"],
        })),
      );
    }

    resolveModel(provider, model, _signal) {
      const { client } = this.getAccountOrThrow(provider);
      const catalog = client.getCachedCatalog?.();
      const matched = catalog?.models?.find((m) => m.id === model);
      const efforts = catalog?.efforts?.length ? catalog.efforts : FALLBACK_EFFORTS;
      const defaultEffort = efforts.some((e) => e.id === catalog?.defaultEffort)
        ? catalog.defaultEffort
        : efforts.some((e) => e.id === "high")
          ? "high"
          : efforts[0].id;

      return Promise.resolve({
        provider,
        id: model,
        name: matched?.name || model,
        ...(matched?.description ? { description: matched.description } : {}),
        inputModalities: ["text", "image"],
        context: { contextWindow: catalog?.contextWindow || 1048576 },
        reasoning: {
          efforts: efforts.map((e) => ({
            id: brandString(e.id),
            name: e.name,
            ...(e.description ? { description: e.description } : {}),
          })),
          defaultEffort: brandString(defaultEffort),
        },
      });
    }

    async *stream(options) {
      const { client } = this.getAccountOrThrow(options.provider);
      const queue = createAsyncQueue();

      let nextIndex = 0;
      let openBlock = null;
      let hasContent = false;
      let lastUsage = null;
      let toolCallCancelled = false;
      let activeSessionCancel = null;

      const ensureBlock = (blockType) => {
        if (openBlock && openBlock.blockType === blockType) return openBlock;
        if (openBlock) closeOpenBlock();
        const block = { index: nextIndex++, blockType, text: "" };
        openBlock = block;
        queue.push({ type: "block-start", index: block.index, blockType });
        return block;
      };

      const closeOpenBlock = () => {
        if (!openBlock) return;
        const { index, blockType, text } = openBlock;
        openBlock = null;
        if (blockType === "text") {
          queue.push({ type: "block-end", index, block: { type: "text", text } });
        } else if (blockType === "reasoning") {
          queue.push({ type: "block-end", index, block: { type: "reasoning", text } });
        }
      };

      const promptBlocks = buildPromptBlocks({
        system: options.system,
        messages: options.messages,
        tools: options.tools,
      });

      let mcpBridge = null;
      try {
        mcpBridge = await createMcpToolBridge({
          tools: options.tools,
          onToolCallCaptured: () => {
            if (!toolCallCancelled && activeSessionCancel) {
              toolCallCancelled = true;
              activeSessionCancel();
            }
          },
        });
      } catch (err) {
        yield {
          type: "finish",
          reason: {
            kind: "error",
            failure: {
              message: `Failed to start MCP tool bridge: ${err instanceof Error ? err.message : String(err)}`,
              code: "AGY_ACP_MCP_ERROR",
            },
          },
        };
        return;
      }

      const task = (async () => {
        try {
          const result = await client.runPrompt({
            modelId: options.model,
            thoughtLevel: options.reasoningEffort,
            promptBlocks,
            mcpServers: mcpBridge ? [mcpBridge.mcpServer] : [],
            signal: options.signal,
            onSessionReady: ({ cancel }) => {
              activeSessionCancel = cancel;
              if (mcpBridge && mcpBridge.getCapturedCalls().length > 0 && !toolCallCancelled) {
                toolCallCancelled = true;
                cancel();
              }
            },
            onUpdate: (update) => {
              if (!update || typeof update !== "object") return;
              switch (update.sessionUpdate) {
                case "agent_thought_chunk": {
                  const text = update.content?.type === "text" ? update.content.text : "";
                  if (!text) return;
                  hasContent = true;
                  const block = ensureBlock("reasoning");
                  block.text += text;
                  queue.push({ type: "reasoning-delta", index: block.index, text });
                  break;
                }
                case "agent_message_chunk": {
                  const text = update.content?.type === "text" ? update.content.text : "";
                  if (!text) return;
                  hasContent = true;
                  const block = ensureBlock("text");
                  block.text += text;
                  queue.push({ type: "text-delta", index: block.index, text });
                  break;
                }
                case "usage_update": {
                  const turnUsage = update._meta?.antigravity?.turnUsage;
                  if (turnUsage) {
                    const mapped = mapUsage(turnUsage);
                    if (mapped) lastUsage = mapped;
                  }
                  break;
                }
                default:
                  break;
              }
            },
          });

          closeOpenBlock();

          const mappedFinalUsage = mapUsage(result.usage) ?? lastUsage;
          const capturedCalls = mcpBridge ? mcpBridge.getCapturedCalls() : [];
          for (const call of capturedCalls) {
            hasContent = true;
            const index = nextIndex++;
            const id = brandString(call.id);
            queue.push({ type: "block-start", index, blockType: "tool-call" });
            queue.push({
              type: "tool-call-delta",
              index,
              id,
              name: call.name,
              argumentsDelta: call.arguments,
            });
            queue.push({
              type: "block-end",
              index,
              block: { type: "tool-call", id, name: call.name, arguments: call.arguments },
            });
          }

          if (mappedFinalUsage) {
            queue.push({ type: "usage", usage: mappedFinalUsage });
          }

          if (capturedCalls.length > 0) {
            queue.push({ type: "finish", reason: { kind: "tool-calls" } });
          } else if (options.signal?.aborted || result.stopReason === "cancelled") {
            queue.push({
              type: "finish",
              reason: {
                kind: "aborted",
                failure: { message: "agy acp turn cancelled", code: "ABORTED" },
              },
            });
          } else if (result.stopReason === "max_tokens") {
            queue.push({ type: "finish", reason: { kind: "max-tokens" } });
          } else if (!hasContent) {
            queue.push({
              type: "finish",
              reason: {
                kind: "error",
                failure: {
                  message: `model "${options.model}" on "${options.provider}" returned a completed response with no content`,
                  code: "EMPTY_RESPONSE",
                },
              },
            });
          } else {
            queue.push({ type: "finish", reason: { kind: "stop" } });
          }
        } catch (err) {
          closeOpenBlock();
          const message = err instanceof Error ? err.message : String(err);
          const isAbort = options.signal?.aborted || err?.name === "AbortError";
          queue.push({
            type: "finish",
            reason: isAbort
              ? {
                  kind: "aborted",
                  failure: { message: message || "Request aborted", code: "ABORTED" },
                }
              : {
                  kind: "error",
                  failure: { message, code: classifyErrorCode(message) },
                },
          });
        } finally {
          if (mcpBridge) {
            await mcpBridge.close().catch(() => {});
          }
          queue.close();
        }
      })();

      try {
        for await (const chunk of queue) {
          yield chunk;
        }
      } finally {
        await task;
      }
    }

    dispose() {
      for (const client of this.clients.values()) {
        client.dispose();
      }
      this.clients.clear();
      this.accounts.clear();
    }
  };
}
