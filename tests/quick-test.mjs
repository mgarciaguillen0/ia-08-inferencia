#!/usr/bin/env node
// Quick test: measures prefill tok/s, generation tok/s and intelligence score
// of an OpenAI-compatible server. Always the same script for every
// configuration, so results are comparable. No dependencies.
//
// Usage: node tests/quick-test.mjs <baseURL> <model> <configuration>
// Example: node tests/quick-test.mjs http://127.0.0.1:8000/v1 model-name llamacpp-model-q4

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [baseURL, model, configuration] = process.argv.slice(2);
if (!baseURL || !model || !configuration) {
  console.error("Usage: node tests/quick-test.mjs <baseURL> <model> <configuration>");
  process.exit(1);
}

const url = baseURL.replace(/\/$/, "") + "/chat/completions";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function round(value, decimals = 2) {
  return Number(value.toFixed(decimals));
}

// Strips reasoning from an answer: <think>...</think> blocks are ignored when
// checking correctness. reasoning_content is never part of `content` anyway.
function stripReasoning(text) {
  if (!text) return "";
  return text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}

// Streams a chat completion and returns timing plus the assembled answer.
// startAt is recorded right before the request goes out.
async function chatStream(body) {
  const startAt = performance.now() / 1000;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status} from server: ${text.slice(0, 300)}`);
  }
  if (!res.body) throw new Error("Server returned no body");

  const decoder = new TextDecoder();
  let buffer = "";
  let firstChunkAt = null; // first chunk carrying content or reasoning_content
  let lastChunkAt = null; // last chunk carrying content or reasoning_content
  let content = "";
  let reasoning = "";
  let toolCalls = null;
  let usage = null;

  for await (const chunkBytes of res.body) {
    buffer += decoder.decode(chunkBytes, { stream: true });
    let newlineIndex;
    while ((newlineIndex = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, newlineIndex).trim();
      buffer = buffer.slice(newlineIndex + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") continue;
      let parsed;
      try {
        parsed = JSON.parse(data);
      } catch {
        continue;
      }
      if (parsed.usage) usage = parsed.usage;
      const choice = parsed.choices && parsed.choices[0];
      if (!choice) continue;
      const delta = choice.delta || {};
      const hasContent = typeof delta.content === "string" && delta.content.length > 0;
      const hasReasoning =
        typeof delta.reasoning_content === "string" && delta.reasoning_content.length > 0;
      if (hasContent || hasReasoning) {
        const now = performance.now() / 1000;
        if (firstChunkAt === null) firstChunkAt = now;
        lastChunkAt = now;
        if (hasContent) content += delta.content;
        if (hasReasoning) reasoning += delta.reasoning_content;
      }
      if (Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0) {
        toolCalls = toolCalls || [];
        for (const tc of delta.tool_calls) {
          const index = tc.index || 0;
          toolCalls[index] = toolCalls[index] || {
            id: "",
            type: "function",
            function: { name: "", arguments: "" },
          };
          if (tc.id) toolCalls[index].id = tc.id;
          if (tc.function) {
            if (tc.function.name) toolCalls[index].function.name += tc.function.name;
            if (tc.function.arguments) toolCalls[index].function.arguments += tc.function.arguments;
          }
        }
      }
    }
  }

  return { content, reasoning, toolCalls, usage, startAt, firstChunkAt, lastChunkAt };
}

// ---------------------------------------------------------------------------
// 1+2. Prefill and generation (same request, streamed, repeated 3x, median)
// ---------------------------------------------------------------------------

// Fixed body text, generated in the script. Repeated to reach ~3000 tokens.
const FILLER =
  "The harbor town woke slowly, fishing boats returning with the first light while " +
  "bakers opened their doors and the smell of bread drifted down the narrow streets. " +
  "Children carried books to school past the old fountain where coins still glinted " +
  "on the stones. On the hill above the roofs, the lighthouse keeper polished the lens " +
  "and checked the log for the night watch. Far out at sea, the water changed color " +
  "as currents met, and gulls turned in the wind looking for breakfast. By noon the " +
  "market square filled with voices, scales, and the bright colors of vegetables from " +
  "the surrounding farms. Everyone had a small task for the day, and the town moved " +
  "through it together, the way it had for generations.";

function buildPrefillPrompt() {
  // Random number at the front so the prefix cache cannot fake the measurement.
  const nonce = Math.floor(Math.random() * 1_000_000_000);
  const parts = [`Random number: ${nonce}.`, ""];
  // ~15 repetitions of the filler paragraph (~190 tokens each) ≈ 3000 tokens.
  for (let i = 0; i < 15; i++) parts.push(FILLER);
  parts.push("", "Summarize the text in one sentence.");
  return parts.join("\n");
}

async function measurePrefillGeneration() {
  const prefillSamples = [];
  const generationSamples = [];

  for (let i = 0; i < 3; i++) {
    // Fresh prompt per run: a new random nonce defeats the prefix cache,
    // otherwise the server reuses the KV cache and the measurement is fake.
    const prompt = buildPrefillPrompt();
    const result = await chatStream({
      model,
      messages: [{ role: "user", content: prompt }],
      max_tokens: 400,
      temperature: 0,
      stream: true,
      stream_options: { include_usage: true },
    });

    const promptTokens = result.usage && result.usage.prompt_tokens;
    const completionTokens = result.usage && result.usage.completion_tokens;
    if (!promptTokens || !completionTokens) {
      throw new Error("Server did not report usage (prompt_tokens/completion_tokens)");
    }
    if (result.firstChunkAt === null || result.lastChunkAt === null) {
      throw new Error("Server streamed no content");
    }

    // Prefill: prompt tokens per second until the first response chunk.
    // The first chunk is the first one carrying content or reasoning_content.
    const prefillSeconds = result.firstChunkAt - result.startAt;
    const prefillTps = promptTokens / prefillSeconds;
    prefillSamples.push(prefillTps);

    // Generation: completion tokens per second between first and last chunk.
    const generationSeconds = result.lastChunkAt - result.firstChunkAt;
    const generationTps = completionTokens / generationSeconds;
    generationSamples.push(generationTps);

    console.log(
      `  speed run ${i + 1}/3: prompt=${promptTokens} completion=${completionTokens} ` +
        `prefill=${round(prefillTps)} tok/s generation=${round(generationTps)} tok/s`
    );
  }

  return {
    prefill_tps: round(median(prefillSamples)),
    generation_tps: round(median(generationSamples)),
  };
}

// ---------------------------------------------------------------------------
// 3. Intelligence: 10 fixed questions with verifiable answers
// ---------------------------------------------------------------------------

const WEATHER_TOOL = {
  type: "function",
  function: {
    name: "get_weather",
    description: "Get the current weather for a city.",
    parameters: {
      type: "object",
      properties: {
        city: { type: "string", description: "City name" },
        unit: { type: "string", enum: ["celsius", "fahrenheit"], description: "Temperature unit" },
      },
      required: ["city", "unit"],
    },
  },
};

function parseJsonLoose(text) {
  // Try to find a JSON object inside the answer.
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    return JSON.parse(match[0]);
  } catch {
    return null;
  }
}

function checkToolCall(toolCalls, expectedName, expectedArgs) {
  if (!Array.isArray(toolCalls) || toolCalls.length === 0) return false;
  return toolCalls.some((tc) => {
    if (!tc || !tc.function) return false;
    if (tc.function.name !== expectedName) return false;
    let args;
    try {
      args = JSON.parse(tc.function.arguments || "{}");
    } catch {
      return false;
    }
    return Object.entries(expectedArgs).every(
      ([key, value]) => String(args[key]).toLowerCase() === String(value).toLowerCase()
    );
  });
}

// Each question: { id, category, messages, expected, check(answer, toolCalls) }
const QUESTIONS = [
  // --- calculation and logic (numeric answer) ---
  {
    id: "calc-1",
    category: "calculation",
    messages: [{ role: "user", content: "What is 17 * 23? Reply with only the number." }],
    expected: "391",
    check: (answer) => stripReasoning(answer).replace(/[^\d-]/g, "") === "391",
  },
  {
    id: "calc-2",
    category: "calculation",
    messages: [
      {
        role: "user",
        content:
          "A train leaves at 9:40 and travels for 2 hours and 35 minutes. What time does it arrive? " +
          "Reply with only the time in HH:MM format.",
      },
    ],
    expected: "12:15",
    check: (answer) => stripReasoning(answer).includes("12:15"),
  },
  {
    id: "calc-3",
    category: "logic",
    messages: [
      {
        role: "user",
        content:
          "All bloops are razzies. All razzies are lazzies. Are all bloops definitely lazzies? " +
          "Answer with only yes or no.",
      },
    ],
    expected: "yes",
    check: (answer) => /^yes\b/i.test(stripReasoning(answer)),
  },
  // --- extract data from a short text into JSON with concrete keys ---
  {
    id: "extract-1",
    category: "extraction",
    messages: [
      {
        role: "user",
        content:
          "Extract the data from this text and reply with only a JSON object with the keys name, age, and city. " +
          'Text: "Maria Lopez, 34 years old, lives in Barcelona."\nReply with only the JSON.',
      },
    ],
    expected: { name: "Maria Lopez", age: 34, city: "Barcelona" },
    check: (answer) => {
      const obj = parseJsonLoose(stripReasoning(answer));
      return obj && obj.name === "Maria Lopez" && Number(obj.age) === 34 && obj.city === "Barcelona";
    },
  },
  {
    id: "extract-2",
    category: "extraction",
    messages: [
      {
        role: "user",
        content:
          "Extract the data from this text and reply with only a JSON object with the keys product, price, and in_stock. " +
          'Text: "The Wireless Mouse costs 25 euros and is currently in stock."\nReply with only the JSON.',
      },
    ],
    expected: { product: "Wireless Mouse", price: 25, in_stock: true },
    check: (answer) => {
      const obj = parseJsonLoose(stripReasoning(answer));
      return (
        obj &&
        obj.product === "Wireless Mouse" &&
        Number(obj.price) === 25 &&
        obj.in_stock === true
      );
    },
  },
  {
    id: "extract-3",
    category: "extraction",
    messages: [
      {
        role: "user",
        content:
          "Extract the data from this text and reply with only a JSON object with the keys flight, from, and to. " +
          'Text: "Flight IB6123 departs from Madrid and lands in London at gate B14."\nReply with only the JSON.',
      },
    ],
    expected: { flight: "IB6123", from: "Madrid", to: "London" },
    check: (answer) => {
      const obj = parseJsonLoose(stripReasoning(answer));
      return obj && obj.flight === "IB6123" && obj.from === "Madrid" && obj.to === "London";
    },
  },
  // --- follow an exact format ---
  {
    id: "format-1",
    category: "format",
    messages: [
      {
        role: "user",
        content: "Reply with only the word uppercase, written in capital letters. Nothing else.",
      },
    ],
    expected: "UPPERCASE",
    check: (answer) => stripReasoning(answer) === "UPPERCASE",
  },
  {
    id: "format-2",
    category: "format",
    messages: [
      {
        role: "user",
        content: "Reply with only a single word in lowercase that rhymes with 'cat'. Nothing else.",
      },
    ],
    expected: "any single lowercase word",
    check: (answer) => /^[a-z]+$/.test(stripReasoning(answer)),
  },
  // --- tool calling: get_weather(city, unit) ---
  {
    id: "tool-1",
    category: "tool",
    messages: [
      { role: "user", content: "What is the weather in Paris in celsius? Use the get_weather tool." },
    ],
    expected: "tool_calls get_weather(city=Paris, unit=celsius)",
    check: (answer, toolCalls) =>
      checkToolCall(toolCalls, "get_weather", { city: "paris", unit: "celsius" }),
  },
  {
    id: "tool-2",
    category: "tool",
    messages: [
      {
        role: "user",
        content: "Use the get_weather tool to check the temperature of Tokyo in fahrenheit.",
      },
    ],
    expected: "tool_calls get_weather(city=Tokyo, unit=fahrenheit)",
    check: (answer, toolCalls) =>
      checkToolCall(toolCalls, "get_weather", { city: "tokyo", unit: "fahrenheit" }),
  },
];

async function measureIntelligence() {
  const details = [];
  let score = 0;

  for (const q of QUESTIONS) {
    const body = {
      model,
      messages: q.messages,
      max_tokens: 2000,
      temperature: 0,
      stream: true,
      stream_options: { include_usage: true },
    };
    if (q.category === "tool") body.tools = [WEATHER_TOOL];

    let correct = false;
    let answerText = "";
    let toolCalls = null;
    let error = null;
    try {
      const result = await chatStream(body);
      answerText = stripReasoning(result.content);
      toolCalls = result.toolCalls;
      correct = q.check(answerText, toolCalls);
    } catch (e) {
      error = e.message;
    }
    if (correct) score++;

    details.push({
      id: q.id,
      category: q.category,
      correct,
      expected: q.expected,
      answer: toolCalls ? { tool_calls: toolCalls } : answerText,
      ...(error ? { error } : {}),
    });
    console.log(`  ${q.id} (${q.category}): ${correct ? "OK" : "FAIL"}${error ? " - " + error : ""}`);
  }

  return { score, details };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  console.log("Quick test");
  console.log(`  server: ${url}`);
  console.log(`  model: ${model}`);
  console.log(`  configuration: ${configuration}`);
  console.log("");

  // Check the server responds before doing anything expensive.
  try {
    const probe = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: "Hi" }],
        max_tokens: 1,
        temperature: 0,
      }),
    });
    if (!probe.ok) {
      const text = await probe.text().catch(() => "");
      throw new Error(`HTTP ${probe.status}: ${text.slice(0, 300)}`);
    }
  } catch (e) {
    console.error(`ERROR: server did not respond at ${url}: ${e.message}`);
    process.exit(1);
  }

  console.log("Measuring prefill and generation (3 runs, median):");
  let speed;
  try {
    speed = await measurePrefillGeneration();
  } catch (e) {
    console.error(`ERROR: speed measurement failed: ${e.message}`);
    process.exit(1);
  }
  console.log(`  prefill: ${speed.prefill_tps} tok/s (median)`);
  console.log(`  generation: ${speed.generation_tps} tok/s (median)`);
  console.log("");

  console.log("Measuring intelligence (10 questions):");
  let intelligence;
  try {
    intelligence = await measureIntelligence();
  } catch (e) {
    console.error(`ERROR: intelligence measurement failed: ${e.message}`);
    process.exit(1);
  }
  console.log(`  score: ${intelligence.score}/10`);
  console.log("");

  const date = new Date().toISOString().slice(0, 10);
  const result = {
    date,
    configuration,
    model,
    prefill_tps: speed.prefill_tps,
    generation_tps: speed.generation_tps,
    score: intelligence.score,
    questions: intelligence.details,
  };

  const outDir = join(process.cwd(), "results", `${date}-${configuration}`);
  mkdirSync(outDir, { recursive: true });
  const outFile = join(outDir, "result.json");
  writeFileSync(outFile, JSON.stringify(result, null, 2) + "\n");
  console.log(`Result written to ${outFile}`);
}

main().catch((e) => {
  console.error(`ERROR: ${e.message}`);
  process.exit(1);
});