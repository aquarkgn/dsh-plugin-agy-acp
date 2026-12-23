/**
 * Serializes DeepSeek Harness GenerateOptions (system + messages + tools)
 * into ACP session/prompt content blocks.
 */

function extractBlockTextAndImages(content, outText, outImages) {
  if (typeof content === "string") {
    if (content.length > 0) outText.push(content);
    return;
  }
  if (!Array.isArray(content)) return;
  for (const block of content) {
    if (!block || typeof block !== "object") continue;
    switch (block.type) {
      case "text":
        if (typeof block.text === "string" && block.text.length > 0) {
          outText.push(block.text);
        }
        break;
      case "reasoning":
        if (typeof block.text === "string" && block.text.length > 0) {
          outText.push(`<thinking>\n${block.text}\n</thinking>`);
        }
        break;
      case "tool-call":
        outText.push(
          `[Tool Call ${block.name ?? ""} (${block.id ?? ""})]: ${typeof block.arguments === "string" ? block.arguments : JSON.stringify(block.arguments ?? {})}`,
        );
        break;
      case "image":
        if (typeof block.data === "string" && typeof block.mimeType === "string") {
          outImages.push({
            type: "image",
            mimeType: block.mimeType,
            data: block.data,
          });
        } else {
          outText.push("[Image attachment omitted: inline base64 data unavailable]");
        }
        break;
      case "tool-addition":
      case "tool-removal":
        // Projected separately via MCP tools/list.
        break;
      default:
        if (typeof block.text === "string" && block.text.length > 0) {
          outText.push(block.text);
        }
        break;
    }
  }
}

export function buildPromptBlocks({ system, messages, tools }) {
  const sections = [];
  const images = [];

  if (typeof system === "string" && system.trim().length > 0) {
    sections.push(`[System]\n${system.trim()}`);
  }

  const activeTools = Array.isArray(tools) ? tools.filter((t) => t && !t.deferLoading) : [];
  if (activeTools.length > 0) {
    sections.push(
      [
        "[Host Tool Policy]",
        "You are acting as the model backend for DeepSeek Harness.",
        'When you need to execute an action or read/write files, call ONLY the MCP tools exposed by server "dsh-tools".',
        "Do NOT call built-in local file, shell, or terminal tools.",
      ].join("\n"),
    );
  }

  if (Array.isArray(messages)) {
    for (const msg of messages) {
      if (!msg || typeof msg !== "object") continue;
      const textParts = [];
      extractBlockTextAndImages(msg.content, textParts, images);
      const joined = textParts.join("\n").trim();
      if (!joined && msg.role !== "tool") continue;

      switch (msg.role) {
        case "system":
          sections.push(`[System]\n${joined}`);
          break;
        case "developer":
          sections.push(`[Developer]\n${joined}`);
          break;
        case "user":
          sections.push(`[User]\n${joined}`);
          break;
        case "assistant":
          sections.push(`[Assistant]\n${joined}`);
          break;
        case "tool": {
          const errTag = msg.isError ? " ERROR" : "";
          sections.push(`[Tool Result (${msg.toolCallId ?? ""})${errTag}]\n${joined}`);
          break;
        }
        default:
          sections.push(`[${String(msg.role)}]\n${joined}`);
          break;
      }
    }
  }

  const fullText = sections.join("\n\n").trim();
  const blocks = [];
  if (fullText.length > 0) {
    blocks.push({ type: "text", text: fullText });
  }
  for (const img of images) {
    blocks.push(img);
  }
  if (blocks.length === 0) {
    blocks.push({ type: "text", text: "" });
  }
  return blocks;
}
