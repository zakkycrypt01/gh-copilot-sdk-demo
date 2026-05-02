# Control your PC from Telegram, with plain English

> GitHub Copilot Dev Day — Abdulaleem Zakariyah

You are sitting at the back of a room. Your laptop is on the table at the front. You pick up your phone, open Telegram, and type `open chrome and go to github.com`. Your laptop does it.

That is what we are building. A Telegram bot powered by the Copilot SDK that receives plain English, understands the intent, calls a tool that executes on your machine, and confirms back to your phone.

---

## How it works

```
Your phone (Telegram)
        ↓
  Telegram bot (Node.js)
        ↓
  Copilot SDK  ← the backbone
        ↓
  Your custom tools  ← what makes it powerful
        ↓
  Your machine does something real
```

---

## Prerequisites

- **GitHub Copilot CLI** installed and authenticated — [Installation guide](https://docs.github.com/en/copilot/how-tos/set-up/install-copilot-cli)
- **Node.js 18+** — run `node --version` to confirm
- **A Telegram bot token** — create one via [@BotFather](https://t.me/BotFather). Send `/newbot` and copy the token.

Verify the CLI is working:

```bash
copilot --version
```

---

## Steps

1. [Install the SDK](#step-1--install-the-sdk)
2. [Send your first message](#step-2--send-your-first-message)
3. [Add streaming responses](#step-3--add-streaming-responses)
4. [Multi-turn conversation with sendAndWait](#step-4--multi-turn-conversation-with-sendandwait)
5. [Connect Telegram](#step-5--connect-telegram)
6. [Add custom tools](#step-6--add-custom-tools)
7. [How tools work](#how-tools-work)
8. [The full interactive bot](#step-7--the-full-interactive-bot)
9. [What's next — MCP, agents, system message](#whats-next)
10. [External CLI server](#connecting-to-an-external-cli-server)
11. [Telemetry](#telemetry-and-observability)
12. [Learn more](#learn-more)

---

## Step 1 — Install the SDK

Create a new project directory and install the packages.

```bash
mkdir pc-controller && cd pc-controller
npm init -y
npm install @github/copilot-sdk node-telegram-bot-api @nut-tree-fork/nut-js tsx
```

Then open `package.json` and add `"type": "module"`. This enables ES module imports which the SDK requires.

```json
{
  "name": "pc-controller",
  "type": "module",
  "scripts": {
    "start": "npx tsx bot.ts"
  }
}
```

Three packages, three jobs. `@github/copilot-sdk` is the brain. `node-telegram-bot-api` handles Telegram messages. `@nut-tree-fork/nut-js` gives real control over the machine — keyboard, mouse, screen.

---

## Step 2 — Send your first message

Before connecting anything to Telegram, let's make sure the SDK works. Create `index.ts`:

```typescript
import { CopilotClient, approveAll } from "@github/copilot-sdk";

const client = new CopilotClient();
await client.start(); // required before creating a session

const session = await client.createSession({
    model: "gpt-4.1",
    onPermissionRequest: approveAll,
});

const response = await session.sendAndWait({ prompt: "What is 2 + 2?" });
console.log(response?.data.content);

await client.stop();
process.exit(0);
```

```bash
$ npx tsx index.ts
4
```

`client.start()` is required — it starts the underlying Copilot CLI process. `approveAll` automatically grants any permission the session requests. The SDK created a session, sent the prompt, waited for a response, and printed it.

Yes, we just used a GPT-4.1 model to compute 2 + 2. The most expensive calculator you will ever own. But these same lines are the foundation of everything we build next.

---

## Step 3 — Add streaming responses

Right now you wait for the full response. Streaming lets you see each token as it is generated. Update `index.ts`:

```typescript
import { CopilotClient, approveAll } from "@github/copilot-sdk";

const client = new CopilotClient();
await client.start();

const session = await client.createSession({
    model: "gpt-4.1",
    streaming: true,
    onPermissionRequest: approveAll,
});

// fires for every chunk as the model generates it
session.on("assistant.message_delta", (e) => {
    process.stdout.write(e.data.deltaContent);
});

// fires when the model finishes
session.on("session.idle", () => {
    console.log();
});

await session.sendAndWait({ prompt: "Tell me something interesting" });

await client.stop();
process.exit(0);
```

Run it and watch the response appear word by word. That is the event system. `assistant.message_delta` fires for each chunk. `session.idle` fires when generation is complete.

### Event subscription methods

| Method | Description |
|--------|-------------|
| `on(handler)` | Subscribe to all events. Returns an unsubscribe function. |
| `on(eventType, handler)` | Subscribe to a specific event type by name. Returns an unsubscribe function. |

```typescript
// subscribe to all events
const unsub = session.on((event) => {
    console.log("Event:", event.type);
});

// subscribe to a specific event type
const unsubIdle = session.on("session.idle", () => {
    console.log("Session is idle");
});

// unsubscribe when done
unsub();
unsubIdle();
```

> **Telegram and streaming:** Telegram's bot API is send/receive, not a stream. The terminal streams visibly on the projector while Telegram receives the complete response when generation finishes. Both are happening simultaneously.

---

## Step 4 — Multi-turn conversation with sendAndWait

Before we connect Telegram, there is one concept worth understanding on its own: **a session is stateful**. Every `sendAndWait` call within the same session remembers everything said before. The model has full context across messages.

This is the interactive assistant pattern — a loop that keeps asking for input and sending it to the same session:

```typescript
import { CopilotClient, approveAll } from "@github/copilot-sdk";
import * as readline from "readline";

const client = new CopilotClient();
await client.start();

const session = await client.createSession({
    model: "gpt-4.1",
    streaming: true,
    onPermissionRequest: approveAll,
});

session.on("assistant.message_delta", (e) => {
    process.stdout.write(e.data.deltaContent);
});

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
});

console.log("Assistant is ready. Type 'exit' to quit.\n");

const prompt = () => {
    rl.question("You: ", async (input) => {
        if (input.toLowerCase() === "exit") {
            await client.stop();
            rl.close();
            return;
        }

        process.stdout.write("Assistant: ");
        await session.sendAndWait({ prompt: input });
        console.log("\n");
        prompt(); // keep the loop going
    });
};

prompt();
```

```
You: What is the capital of France?
Assistant: Paris.

You: What is its population?
Assistant: About 2.1 million in the city proper.
```

The second question has no mention of France — the model knows from context. That is `sendAndWait` on a persistent session.

Our Telegram bot achieves the same thing. The session is created once outside the message handler, so every message the bot receives is part of the same ongoing conversation.

---

## Step 5 — Connect Telegram

Every message your bot receives gets passed to the SDK session. The response goes back to the chat. Create `bot.ts`:

```typescript
import { CopilotClient, approveAll } from "@github/copilot-sdk";
import TelegramBot from "node-telegram-bot-api";

const tg = new TelegramBot(process.env.TELEGRAM_TOKEN!, { polling: true });

const client = new CopilotClient();
await client.start();

const session = await client.createSession({
    model: "gpt-4.1",
    streaming: true,
    onPermissionRequest: approveAll,
});

// stream to terminal so we can watch the model think live
session.on("assistant.message_delta", (e) => {
    process.stdout.write(e.data.deltaContent);
});

tg.on("message", async (msg) => {
    const chatId = msg.chat.id;
    const text = msg.text ?? "";

    try {
        const res = await session.sendAndWait({ prompt: text });
        const reply = res?.data.content ?? "Done.";
        await tg.sendMessage(chatId, reply);
    } catch (err) {
        await tg.sendMessage(chatId, "Error executing request");
    }
});

console.log("Bot is running. Open Telegram and say something.");
```

```bash
$ TELEGRAM_TOKEN=your_token npx tsx bot.ts
Bot is running. Open Telegram and say something.
```

Your phone is now connected to the SDK. Telegram polls for new messages and passes each one to `sendAndWait`. The session processes it and the response goes back to your chat. The bot remembers the conversation because the session stays alive.

---

## Step 6 — Add custom tools

This is where the bot becomes something different. Tools are functions you define that the SDK calls when it decides they are needed. You write the logic, the model decides when to use it.

Each handler logs itself when it fires — the `console.log` inside each handler is what prints the arrow lines to the terminal during the demo. The SDK has no separate tool call event, so the logging lives inside the handler where it belongs.

We are giving the bot eight tools:

| Tool | What it does |
|------|-------------|
| `open_application` | Opens any installed app and focuses it |
| `close_application` | Quits a running application |
| `navigate_url` | Opens Chrome and goes to a URL |
| `type_text` | Types text into the active window |
| `press_shortcut` | Presses a keyboard shortcut |
| `show_desktop` | Minimizes all windows |
| `take_screenshot` | Captures the screen |
| `click_position` | Clicks at x,y coordinates |

The OS-specific tools have separate implementations. Select yours:

<details open>
<summary><strong>Windows</strong></summary>

```typescript
import { CopilotClient, defineTool, approveAll } from "@github/copilot-sdk";
import TelegramBot from "node-telegram-bot-api";
import { keyboard, mouse, screen, Key, Button, Point } from "@nut-tree-fork/nut-js";
import { exec } from "child_process";
import { promisify } from "util";

const run = promisify(exec);
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

const openApplication = defineTool("open_application", {
    description: "Open a desktop application like Chrome, VS Code, Spotify",
    parameters: { type: "object", properties: { app: { type: "string" } }, required: ["app"] },
    handler: async (args: any) => {
        const { app } = args as { app: string };
        console.log(`→ tool: open_application({ app: "${app}" })`);
        await run(`cmd /c start "" "${app}"`);
        await wait(800);
        return { success: true, message: `Opened ${app}` };
    }
});

const closeApplication = defineTool("close_application", {
    description: "Close an application by name",
    parameters: { type: "object", properties: { app: { type: "string" } }, required: ["app"] },
    handler: async (args: any) => {
        const { app } = args as { app: string };
        console.log(`→ tool: close_application({ app: "${app}" })`);
        const exe = app.endsWith(".exe") ? app : `${app}.exe`;
        await run(`taskkill /IM "${exe}" /F`);
        return { success: true };
    }
});

const navigateUrl = defineTool("navigate_url", {
    description: "Open Chrome and go to a URL",
    parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
    handler: async (args: any) => {
        const { url } = args as { url: string };
        console.log(`→ tool: navigate_url({ url: "${url}" })`);
        await run(`cmd /c start chrome "${url}"`);
        return { success: true, message: `Opened ${url}` };
    }
});

const showDesktop = defineTool("show_desktop", {
    description: "Show desktop / minimize all windows",
    parameters: { type: "object", properties: {} },
    handler: async () => {
        console.log("→ tool: show_desktop({})");
        // Win+D shows the desktop on Windows
        await keyboard.pressKey(Key.LeftSuper, Key.D);
        return { success: true };
    }
});
```

</details>

<details>
<summary><strong>macOS</strong></summary>

```typescript
const openApplication = defineTool("open_application", {
    description: "Open a desktop application like Chrome, VS Code, Spotify",
    parameters: { type: "object", properties: { app: { type: "string" } }, required: ["app"] },
    handler: async (args: any) => {
        const { app } = args as { app: string };
        console.log(`→ tool: open_application({ app: "${app}" })`);
        await run(`open -a "${app}"`);
        await wait(800);
        return { success: true, message: `Opened ${app}` };
    }
});

const closeApplication = defineTool("close_application", {
    description: "Close an application by name",
    parameters: { type: "object", properties: { app: { type: "string" } }, required: ["app"] },
    handler: async (args: any) => {
        const { app } = args as { app: string };
        console.log(`→ tool: close_application({ app: "${app}" })`);
        await run(`osascript -e 'quit app "${app}"'`);
        return { success: true };
    }
});

const navigateUrl = defineTool("navigate_url", {
    description: "Open Chrome and go to a URL",
    parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
    handler: async (args: any) => {
        const { url } = args as { url: string };
        console.log(`→ tool: navigate_url({ url: "${url}" })`);
        await run(`open -a "Google Chrome"`);
        await wait(800);
        // Cmd+L focuses the URL bar reliably on any page
        await keyboard.pressKey(Key.LeftSuper, Key.L);
        await wait(200);
        await keyboard.type(url);
        await keyboard.pressKey(Key.Return);
        return { success: true, message: `Opened ${url}` };
    }
});

const showDesktop = defineTool("show_desktop", {
    description: "Show desktop / minimize all windows",
    parameters: { type: "object", properties: {} },
    handler: async () => {
        console.log("→ tool: show_desktop({})");
        await run(`osascript -e 'tell application "System Events" to key code 103 using {command down}'`);
        return { success: true };
    }
});
```

</details>

<details>
<summary><strong>Linux</strong></summary>

```typescript
const openApplication = defineTool("open_application", {
    description: "Open a desktop application like Chrome, VS Code, Spotify",
    parameters: { type: "object", properties: { app: { type: "string" } }, required: ["app"] },
    handler: async (args: any) => {
        const { app } = args as { app: string };
        console.log(`→ tool: open_application({ app: "${app}" })`);
        // wmctrl focuses if already open; xdg-open opens it fresh (sudo apt install wmctrl)
        await run(`wmctrl -a "${app}" || xdg-open "${app}"`);
        await wait(800);
        return { success: true, message: `Opened ${app}` };
    }
});

const closeApplication = defineTool("close_application", {
    description: "Close an application by name",
    parameters: { type: "object", properties: { app: { type: "string" } }, required: ["app"] },
    handler: async (args: any) => {
        const { app } = args as { app: string };
        console.log(`→ tool: close_application({ app: "${app}" })`);
        await run(`pkill -f "${app}"`);
        return { success: true };
    }
});

const navigateUrl = defineTool("navigate_url", {
    description: "Open Chrome and go to a URL",
    parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
    handler: async (args: any) => {
        const { url } = args as { url: string };
        console.log(`→ tool: navigate_url({ url: "${url}" })`);
        await run(`google-chrome`);
        await wait(800);
        // Ctrl+L focuses the URL bar on Linux
        await keyboard.pressKey(Key.LeftControl, Key.L);
        await wait(200);
        await keyboard.type(url);
        await keyboard.pressKey(Key.Return);
        return { success: true, message: `Opened ${url}` };
    }
});

const showDesktop = defineTool("show_desktop", {
    description: "Show desktop / minimize all windows",
    parameters: { type: "object", properties: {} },
    handler: async () => {
        console.log("→ tool: show_desktop({})");
        // wmctrl -k on shows the desktop on most Linux DEs
        await run(`wmctrl -k on`);
        return { success: true };
    }
});
```

</details>

The remaining four tools work the same on all platforms:

```typescript
const typeText = defineTool("type_text", {
    description: "Type text into the active window",
    parameters: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
    handler: async (args: any) => {
        const { text } = args as { text: string };
        console.log(`→ tool: type_text({ text: "${text}" })`);
        await keyboard.type(text);
        return { success: true };
    }
});

const pressShortcut = defineTool("press_shortcut", {
    description: "Press keyboard shortcuts like ctrl+c, win+d, ctrl+v",
    parameters: { type: "object", properties: { shortcut: { type: "string" } }, required: ["shortcut"] },
    handler: async (args: any) => {
        const { shortcut } = args as { shortcut: string };
        console.log(`→ tool: press_shortcut({ shortcut: "${shortcut}" })`);
        const map: Record<string, Key> = {
            ctrl: Key.LeftControl, win: Key.LeftSuper,
            alt: Key.LeftAlt, shift: Key.LeftShift,
            c: Key.C, v: Key.V, t: Key.T, d: Key.D, l: Key.L,
        };
        const keys = shortcut.split("+").map((k: string) => map[k.toLowerCase()]).filter(Boolean);
        await keyboard.pressKey(...keys);
        return { success: true };
    }
});

const takeScreenshot = defineTool("take_screenshot", {
    description: "Take a screenshot",
    parameters: { type: "object", properties: {} },
    handler: async () => {
        console.log("→ tool: take_screenshot({})");
        const width = await screen.width();
        return { success: true, width };
    }
});

const clickPosition = defineTool("click_position", {
    description: "Click at x,y coordinates",
    parameters: {
        type: "object",
        properties: { x: { type: "number" }, y: { type: "number" } },
        required: ["x", "y"]
    },
    handler: async (args: any) => {
        const { x, y } = args as { x: number; y: number };
        console.log(`→ tool: click_position({ x: ${x}, y: ${y} })`);
        await mouse.setPosition(new Point(x, y));
        await mouse.click(Button.LEFT);
        return { success: true };
    }
});
```

---

## How tools work

When you define a tool, you are telling the SDK three things:

1. **What the tool does** — the description. The model reads this to decide if this tool is relevant to the user's request.
2. **What parameters it needs** — the parameters schema. The model uses this to extract arguments from the message and pass them to your handler.
3. **What code to run** — the handler function. Your code. The SDK calls it with the extracted parameters and waits for the result.

When the model receives a message:

1. SDK sends the message to the model along with all available tool descriptions
2. Model picks the right tool and extracts the parameters from the message
3. SDK runs your handler function
4. Handler result goes back to the model as context
5. Model generates the final reply

---

## Step 7 — The full interactive bot

Everything together. Each tool logs itself when it fires — that `console.log` inside each handler is what prints the arrow lines to the terminal on the projector. We also connect to GitHub's MCP server and handle Telegram polling errors gracefully.

```typescript
// ... all tool definitions from Step 6 above
// each handler already has its own console.log — that is how we see tools fire

const tg = new TelegramBot(process.env.TELEGRAM_TOKEN!, { polling: true });

const client = new CopilotClient();
await client.start();

const session = await client.createSession({
    model: "gpt-4.1",
    streaming: true,
    onPermissionRequest: approveAll,

    tools: [
        openApplication, closeApplication, navigateUrl,
        typeText, pressShortcut, showDesktop,
        takeScreenshot, clickPosition,
    ],

    // connect to GitHub MCP server — gives the bot access to repos, issues, PRs
    mcpServers: {
        github: {
            type: "http",
            url: "https://api.githubcopilot.com/mcp/",
            tools: ["*"],
        },
    },

    systemMessage: {
        content: `You are a PC automation engine.

STRICT RULES:
- If the user asks for ANY system action, you MUST call a tool.
- NEVER explain actions. NEVER say you lack permissions.
- If a tool exists, CALL IT.

Examples:
"open chrome" → use open_application
"go to github.com" → use navigate_url
"type hello" → use type_text`
    },
});

// stream model output to terminal so we can watch it think live
session.on("assistant.message_delta", (e) => {
    process.stdout.write(e.data.deltaContent);
});

// silently ignore temporary Telegram network hiccups
tg.on("polling_error", () => {
    console.log("TELEGRAM-NETWORK → temporary error, retrying...");
});

tg.on("message", async (msg) => {
    const chatId = msg.chat.id;
    const text = msg.text ?? "";
    console.log("→ received message from telegram");
    console.log(`→ "${text}"`);

    try {
        const res = await session.sendAndWait({ prompt: text });
        const output = res?.data.content ?? "Done.";
        console.log("→ send response to telegram");
        await tg.sendMessage(chatId, output);
    } catch (err) {
        console.error("[error]", err);
        await tg.sendMessage(chatId, "Error executing request. Check console for details");
    }
});

console.log("Bot is live. Message it on Telegram.");
```

```
$ TELEGRAM_TOKEN=your_token npx tsx bot.ts
Bot is live. Message it on Telegram.
→ received message from telegram
→ "open chrome and go to github.com"
→ tool: open_application({ app: "Google Chrome" })
→ tool: navigate_url({ url: "https://github.com" })
→ send response to telegram
Opened Chrome and navigated to github.com.
```

One Telegram message triggered two tool calls in sequence. The SDK figured out that opening Chrome was a prerequisite for navigating to the URL. You did not write that logic. The model did. The `polling_error` handler keeps the bot alive through temporary network blips. The `mcpServers` config connects it to GitHub's MCP server so the same bot can also query repos, issues, and pull requests.

---

## What's next

### Connect to MCP servers

MCP (Model Context Protocol) servers provide pre-built tools. Connect to GitHub's MCP server to give the bot access to repositories, issues, and pull requests:

```typescript
const session = await client.createSession({
    mcpServers: {
        github: {
            type: "http",
            url: "https://api.githubcopilot.com/mcp/",
            tools: ["*"], // expose all available tools from this server
        },
    },
});
```

### Create custom agents

Define a specialized AI persona for your bot. Pre-select it at session creation with `agent`:

```typescript
const session = await client.createSession({
    customAgents: [{
        name: "pc-controller",
        displayName: "PC Controller",
        description: "Controls the computer via Telegram commands",
        prompt: "You control a computer. Only use the provided tools. Never make things up.",
    }],
    agent: "pc-controller",
});
```

### Customize the system message

Override individual sections of the system prompt while preserving the rest. Available section IDs: `identity`, `tone`, `tool_efficiency`, `environment_context`, `code_change_rules`, `guidelines`, `safety`, `tool_instructions`, `custom_instructions`, `last_instructions`. Each supports `replace`, `remove`, `append`, `prepend`.

```typescript
const session = await client.createSession({
    systemMessage: {
        mode: "customize",
        sections: {
            tone: { action: "replace", content: "Be concise. Confirm every action in one sentence." },
            code_change_rules: { action: "remove" },
        },
        content: "You control a PC via Telegram.",
    },
});
```

---

## Connecting to an external CLI server

By default the SDK manages the Copilot CLI process automatically. You can also run the CLI in server mode separately and connect the SDK to it — useful for keeping the CLI running between SDK restarts to inspect logs, or sharing one CLI instance across multiple clients.

```bash
# start the CLI in server mode separately
copilot --headless --port 4321
```

```typescript
const client = new CopilotClient({
    cliUrl: "localhost:4321",
});

// use the client normally from here
await client.start();
const session = await client.createSession({ model: "gpt-4.1", onPermissionRequest: approveAll });
```

> When `cliUrl` is set, the SDK will not spawn a CLI process. It only connects to the existing server at that address.

---

## Telemetry and observability

The SDK supports [OpenTelemetry](https://opentelemetry.io/) for distributed tracing. Pass a `telemetry` config when creating the client to enable trace export and automatic W3C Trace Context propagation between the SDK and CLI.

```typescript
const client = new CopilotClient({
    telemetry: {
        otlpEndpoint: "http://localhost:4318",
    },
});
```

To write traces to a local file instead:

```typescript
const client = new CopilotClient({
    telemetry: {
        filePath: "./traces.jsonl",
        exporterType: "file",
    },
});
```

Trace context propagates automatically in both directions. SDK calls to the CLI include `traceparent` headers. When the CLI invokes your tool handlers it passes its own span so your tool code runs under the correct parent trace.

> Install `@opentelemetry/api` as a peer dependency to enable full trace instrumentation in Node.js.

---

## Learn more

- [Authentication Guide](https://docs.github.com/en/copilot) — GitHub OAuth, environment variables, and BYOK
- [BYOK (Bring Your Own Key)](https://docs.github.com/en/copilot) — Use your own API keys from Azure AI Foundry, OpenAI, and others
- SDK references: [Node.js](https://github.com/github/copilot-sdk) · [Python](https://github.com/github/copilot-sdk) · [Go](https://github.com/github/copilot-sdk) · [.NET](https://github.com/github/copilot-sdk) · [Java](https://github.com/github/copilot-sdk)
- [Using MCP Servers](https://docs.github.com/en/copilot) — Integrate external tools via Model Context Protocol
- [GitHub MCP Server Documentation](https://github.com/github/github-mcp-server)
- [MCP Servers Directory](https://github.com/modelcontextprotocol/servers) — Browse all available MCP servers
- [OpenTelemetry Instrumentation](https://opentelemetry.io/) — TelemetryConfig options and trace context propagation

---

## You did it.

- ✅ Creating a client and session
- ✅ Sending messages and receiving responses
- ✅ Streaming for real-time output
- ✅ Subscribing to session events
- ✅ Multi-turn conversation with sendAndWait
- ✅ Connecting a Telegram bot to the SDK
- ✅ Defining custom tools that Copilot can call
- ✅ Controlling a real machine with plain English

Now go build something amazing. 🚀

---

*GitHub Copilot Dev Day — [zakkycrypt01](https://zakkycrypt.tech)*
