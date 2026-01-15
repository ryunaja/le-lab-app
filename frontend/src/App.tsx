import React, { useEffect, useRef, useState } from "react";
import "./App.css";

const apiUrl = import.meta.env.VITE_API_URL || "http://localhost:8080";
const maxInitialFetch = 10;
const pageSize = 10; // how many messages to fetch per page when loading older
const pollIntervalMs = 2000;

type RawMessage = {
  // backend returns DB rows converted by the server - accept likely fields
  id?: number;
  text?: string;
  created_at?: string;
  date?: string;
  // there may be other fields but we only need text + timestamp
};

type Message = {
  index: number; // zero-based index in the global message list (computed as from + position)
  text: string;
  createdAt: string;
};

async function fetchMaxIndex(): Promise<number> {
  try {
    const res = await fetch(`${apiUrl}/maxIndex`);
    if (!res.ok) return 0;
    const data = await res.json();
    // backend returns {"maxIndex": len(rows)}
    return Number(data?.maxIndex ?? 0);
  } catch (err) {
    console.error("fetchMaxIndex error", err);
    return 0;
  }
}

/**
 * Fetch messages using backend zero-based slicing endpoint:
 * GET /getMessage/{from}/{to}
 * backend uses Python slicing semantics: values[from:to] where `to` is exclusive.
 *
 * This function computes each message's global zero-based index as `from + position_in_array`.
 */
async function fetchMessages(from: number, to: number): Promise<Message[]> {
  try {
    const res = await fetch(`${apiUrl}/getMessage/${from}/${to}`);
    if (!res.ok) return [];
    const data = await res.json();
    const raw: RawMessage[] = data?.messages ?? [];

    const mapped = raw.map((m, i) => {
      const idx = from + i;
      const created = m.date ?? m.created_at ?? new Date().toISOString();
      return {
        index: idx,
        text: String(m.text ?? ""),
        createdAt: created,
      } as Message;
    });

    return mapped;
  } catch (err) {
    console.error("fetchMessages error", err);
    return [];
  }
}

async function sendMessageToServer(message: string): Promise<void> {
  await fetch(`${apiUrl}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: message }),
  });
}

function formatDate(iso?: string) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

export default function App(): JSX.Element {
  const [messages, setMessages] = useState<Message[]>([]);
  const [earliestIndex, setEarliestIndex] = useState<number | null>(null);
  const [latestIndex, setLatestIndex] = useState<number | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [sending, setSending] = useState(false);
  const [textValue, setTextValue] = useState("");
  const containerRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const isAtBottomRef = useRef(true);
  const pollingRef = useRef<number | null>(null);

  // auto-resize textarea to fit content (with a reasonable cap)
  const adjustTextareaHeight = (ta?: HTMLTextAreaElement | null) => {
    const t = ta ?? textareaRef.current;
    if (!t) return;
    t.style.height = "auto";
    const maxHeight = 200;
    const next = Math.min(t.scrollHeight, maxHeight);
    t.style.height = `${Math.max(40, next)}px`;
  };

  // initial load: fetch last maxInitialFetch messages using zero-based slicing
  useEffect(() => {
    let mounted = true;
    (async () => {
      const maxLen = await fetchMaxIndex(); // length of rows
      // to fetch last N messages we request range [start, maxLen) where start = max(0, maxLen - N)
      const start = Math.max(0, maxLen - maxInitialFetch);
      const fetched = await fetchMessages(start, maxLen); // end is exclusive
      if (!mounted) return;
      setMessages(fetched);
      setEarliestIndex(
        fetched.length ? fetched[0].index : start < maxLen ? start : null,
      );
      setLatestIndex(
        fetched.length
          ? fetched[fetched.length - 1].index
          : maxLen > 0
            ? maxLen - 1
            : null,
      );
      // scroll to bottom after rendering
      requestAnimationFrame(() => {
        containerRef.current?.scrollTo({
          top: containerRef.current.scrollHeight,
        });
      });
    })();
    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // poll for new messages (based on maxIndex length)
  useEffect(() => {
    const poll = async () => {
      try {
        const maxLen = await fetchMaxIndex();
        if (latestIndex === null) return;
        const lastIdx = maxLen > 0 ? maxLen - 1 : -1;
        if (lastIdx > latestIndex) {
          const from = latestIndex + 1;
          const to = maxLen; // exclusive
          const newMsgs = await fetchMessages(from, to);
          if (newMsgs.length) {
            setMessages((prev) => [...prev, ...newMsgs]);
            setLatestIndex(newMsgs[newMsgs.length - 1].index);
            if (isAtBottomRef.current) {
              requestAnimationFrame(() =>
                containerRef.current?.scrollTo({
                  top: containerRef.current.scrollHeight,
                  behavior: "smooth",
                }),
              );
            }
          } else {
            // if no messages returned still update latestIndex to lastIdx
            setLatestIndex(lastIdx >= 0 ? lastIdx : null);
          }
        }
      } catch (err) {
        console.error("polling error", err);
      }
    };

    const id = window.setInterval(poll, pollIntervalMs);
    pollingRef.current = id;
    return () => {
      if (pollingRef.current !== null) {
        window.clearInterval(pollingRef.current);
        pollingRef.current = null;
      }
    };
  }, [latestIndex]);

  // load older messages when scrolled to top
  const loadOlder = async () => {
    if (loadingOlder) return;
    if (earliestIndex === null || earliestIndex <= 0) return;
    setLoadingOlder(true);
    const container = containerRef.current;
    const prevHeight = container?.scrollHeight ?? 0;
    const newStart = Math.max(0, earliestIndex - pageSize);
    const newEnd = earliestIndex; // exclusive
    try {
      const older = await fetchMessages(newStart, newEnd);
      if (older.length) {
        setMessages((prev) => [...older, ...prev]);
        setEarliestIndex(older[0].index);
        requestAnimationFrame(() => {
          if (!container) return;
          const newHeight = container.scrollHeight;
          container.scrollTop = newHeight - prevHeight;
        });
      } else {
        setEarliestIndex(0);
      }
    } catch (err) {
      console.error("loadOlder error", err);
    } finally {
      setLoadingOlder(false);
    }
  };

  const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (el.scrollTop <= 20) {
      loadOlder();
    }
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= 60;
    isAtBottomRef.current = atBottom;
  };

  const handleSend = async () => {
    const text = textValue.trim();
    if (!text) return;
    setSending(true);
    try {
      await sendMessageToServer(text);
      setTextValue("");
      requestAnimationFrame(() => adjustTextareaHeight());
      // Immediately fetch any new messages to reduce latency (poll will also catch up)
      const maxLen = await fetchMaxIndex();
      const lastIdx = maxLen > 0 ? maxLen - 1 : -1;
      if (lastIdx > (latestIndex ?? -1)) {
        const from = (latestIndex ?? -1) + 1;
        const to = maxLen;
        const newMsgs = await fetchMessages(from, to);
        if (newMsgs.length) {
          setMessages((prev) => [...prev, ...newMsgs]);
          setLatestIndex(newMsgs[newMsgs.length - 1].index);
          requestAnimationFrame(() =>
            containerRef.current?.scrollTo({
              top: containerRef.current.scrollHeight,
              behavior: "smooth",
            }),
          );
        }
      }
    } catch (err) {
      console.error("send error", err);
    } finally {
      setSending(false);
    }
  };

  // Shift+Enter => newline, Enter alone => send
  const onKeyDownTextarea = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  const onChangeTextarea = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setTextValue(e.target.value);
    adjustTextareaHeight(e.target);
  };

  useEffect(() => {
    adjustTextareaHeight();
  }, [textValue]);

  return (
    <div className="min-w-screen min-h-screen bg-gray-50 dark:bg-gray-900 text-gray-900 dark:text-gray-100 p-4 sm:p-6">
      <div className="mx-auto h-[calc(100vh-3rem)] sm:h-[calc(100vh-3rem)] flex flex-col">
        <header className="mb-3 sm:mb-4">
          <h1 className="text-xl sm:text-2xl font-semibold">Message Board</h1>
          <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400 mt-1">
            Real-time messages with zero-based slicing (backend)
          </p>
        </header>

        <main className="flex-1 flex flex-col overflow-hidden rounded-lg shadow ring-1 ring-black/5 bg-white dark:bg-gray-800">
          <div
            ref={containerRef}
            onScroll={onScroll}
            role="log"
            aria-live="polite"
            className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-3"
          >
            {loadingOlder && (
              <div className="text-center text-sm text-gray-500 dark:text-gray-400">
                Loading older messages...
              </div>
            )}

            {messages.length === 0 && (
              <div className="text-center text-gray-500 dark:text-gray-400">
                No messages yet
              </div>
            )}

            {messages.map((m) => (
              <article
                key={m.index}
                className="bg-white dark:bg-gray-700 border border-gray-100 dark:border-gray-700 rounded-md p-3 sm:p-4 shadow-sm"
              >
                <div className="text-sm sm:text-base text-gray-800 dark:text-gray-100 whitespace-pre-wrap break-words">
                  {m.text}
                </div>
                <div className="mt-2 text-xs sm:text-xs text-gray-500 dark:text-gray-400">
                  #{m.index} • {formatDate(m.createdAt)}
                </div>
              </article>
            ))}
          </div>

          <div className="border-t border-gray-100 dark:border-gray-700 p-3 sm:p-4">
            {/* Input area: stack on very small screens, inline on sm+ */}
            <div className="flex flex-col sm:flex-row sm:items-start gap-3">
              <textarea
                ref={textareaRef}
                value={textValue}
                onChange={onChangeTextarea}
                onKeyDown={onKeyDownTextarea}
                placeholder="Write a message. Press Enter to send, Shift+Enter for newline."
                aria-label="Message input"
                className="w-full resize-none min-h-[40px] max-h-[200px] p-3 rounded-md border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-indigo-500 text-sm sm:text-base"
                disabled={sending}
              />
              <div className="flex-shrink-0 flex items-center justify-end sm:flex-col gap-2">
                <button
                  onClick={() => void handleSend()}
                  disabled={sending || textValue.trim() === ""}
                  className="w-full sm:w-auto px-4 py-2 rounded-md bg-indigo-600 text-white disabled:opacity-50 disabled:cursor-not-allowed hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-400 text-sm sm:text-base"
                >
                  {sending ? "Sending..." : "Send"}
                </button>
                <div className="text-xs text-gray-500 dark:text-gray-400 mt-0 sm:mt-2">
                  Enter to send · Shift+Enter new line
                </div>
              </div>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
