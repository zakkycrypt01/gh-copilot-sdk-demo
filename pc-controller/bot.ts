import { CopilotClient, defineTool, approveAll } from "@github/copilot-sdk";
import TelegramBot from "node-telegram-bot-api";
import { keyboard, mouse, screen, Key, Button, Point } from "@nut-tree-fork/nut-js";
import { exec } from "child_process";
import { promisify } from "util";

const run = promisify(exec);
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

const ANSI = {
    reset: "\x1b[0m",
    bright: "\x1b[1m",
    green: "\x1b[32m",
};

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

tg.on("polling_error", (err) => {
    // Silently ignore network hiccups
    console.log("TELEGRAM-NETWORK -> temporary error, retrying...");
});


tg.on("message", async (msg) => {
    const chatId = msg.chat.id;
    const text = msg.text ?? "";
    console.log("→ recieved message from telegram");
    console.log(`→ "${text}"`);

    try {
        const res = await session.sendAndWait({ prompt: text });
        const output = res?.data.content ?? "Done.";
        console.log(`${ANSI.bright}${ANSI.green}${output}${ANSI.reset}`);
        console.log("→ send response to telegram");
        await tg.sendMessage(chatId, output);
    }
     catch (err) {
        console.error("[error]", err);
        await tg.sendMessage(chatId, "Error executing request. Check console for details");
    }
});

console.log("Bot is live. Message it on Telegram.");