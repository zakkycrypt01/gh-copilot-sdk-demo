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
await session.sendAndWait({ prompt: "Tell me something interesting" });

await client.stop();
process.exit(0);

