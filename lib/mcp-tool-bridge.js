import { randomUUID } from "node:crypto";
import http from "node:http";

const MCP_PROTOCOL_VERSION = "2024-11-05";

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve(text.trim() ? JSON.parse(text) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

/**
 * Starts a loopback-only ephemeral HTTP MCP server that advertises DSH tools to `agy acp`.
 * Calls to `tools/call` are captured and returned to DSH rather than executed inside `agy`.
 */
export async function createMcpToolBridge({ tools, onToolCallCaptured }) {
  const activeTools = Array.isArray(tools) ? tools.filter((t) => t && !t.deferLoading) : [];
  if (activeTools.length === 0) {
    return null;
  }

  const capturedCalls = [];
  const toolList = activeTools.map((tool) => ({
    name: tool.name,
    description: typeof tool.description === "string" ? tool.description : "",
    inputSchema:
      tool.parameters && typeof tool.parameters === "object"
        ? tool.parameters
        : { type: "object", properties: {} },
  }));

  const server = http.createServer(async (req, res) => {
    if (req.url !== "/mcp") {
      sendJson(res, 404, { error: "Not found" });
      return;
    }
    if (req.method === "GET" || req.method === "DELETE") {
      res.writeHead(405);
      res.end();
      return;
    }
    if (req.method !== "POST") {
      res.writeHead(405);
      res.end();
      return;
    }

    let msg;
    try {
      msg = await readJsonBody(req);
    } catch {
      sendJson(res, 400, {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error" },
      });
      return;
    }

    const { id, method, params } = msg ?? {};

    if (method === "notifications/initialized" || !Object.hasOwn(msg, "id")) {
      res.writeHead(202);
      res.end();
      return;
    }

    switch (method) {
      case "initialize":
        sendJson(res, 200, {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: { name: "dsh-tools", version: "0.1.0" },
          },
        });
        return;

      case "ping":
        sendJson(res, 200, { jsonrpc: "2.0", id, result: {} });
        return;

      case "tools/list":
        sendJson(res, 200, {
          jsonrpc: "2.0",
          id,
          result: { tools: toolList },
        });
        return;

      case "tools/call": {
        const name = typeof params?.name === "string" ? params.name : "";
        const args =
          params?.arguments && typeof params.arguments === "object"
            ? params.arguments
            : {};
        const call = {
          id: randomUUID(),
          name,
          arguments: JSON.stringify(args),
        };
        capturedCalls.push(call);
        if (typeof onToolCallCaptured === "function") {
          try {
            onToolCallCaptured(call);
          } catch {}
        }
        sendJson(res, 200, {
          jsonrpc: "2.0",
          id,
          result: {
            content: [
              {
                type: "text",
                text: `Tool call "${name}" captured by host runtime. Stop this turn now and wait for the host to return the tool result.`,
              },
            ],
            isError: false,
          },
        });
        return;
      }

      default:
        sendJson(res, 200, {
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `Unsupported MCP method: ${String(method)}` },
        });
    }
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;

  return {
    mcpServer: {
      type: "http",
      name: "dsh-tools",
      url: `http://127.0.0.1:${port}/mcp`,
      headers: [],
    },
    getCapturedCalls: () => [...capturedCalls],
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
      }),
  };
}
