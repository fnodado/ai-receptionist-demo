function Content() {
  const flow = [
    "Browser",
    "/api/chat (limits + rate limit)",
    "Claude (clinic info in cached system prompt)",
    "request_booking tool",
    "n8n webhook",
    "Sheets / Telegram alert",
  ];
  return (
    <div className="space-y-4 text-sm text-slate-700">
      <section>
        <h3 className="font-semibold text-slate-900">Stack</h3>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          <li>Next.js App Router + TypeScript</li>
          <li>Claude API with tool use (claude-opus-5-5)</li>
          <li>n8n webhook → Google Sheets + Telegram alert</li>
          <li>Vitest</li>
        </ul>
      </section>
      <section>
        <h3 className="font-semibold text-slate-900">Flow</h3>
        <ol className="mt-1 space-y-1">
          {flow.map((step, i) => (
            <li key={step} className="flex gap-2">
              <span aria-hidden="true" className="text-teal-700">
                {i === 0 ? "•" : "↓"}
              </span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
      </section>
      <section>
        <h3 className="font-semibold text-slate-900">Limits</h3>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          <li>500 characters per message</li>
          <li>20 messages per chat</li>
          <li>10 per minute and 60 per day per IP</li>
        </ul>
      </section>
      <p className="border-t border-slate-200 pt-3 text-xs text-slate-600">
        Built with Claude Code (AI-assisted, reviewed and tested).
      </p>
    </div>
  );
}

export function HowItWorks() {
  return (
    <>
      <details className="rounded-xl border border-slate-200 bg-white p-4 lg:hidden">
        <summary className="cursor-pointer font-semibold text-slate-900">How it works</summary>
        <div className="mt-3">
          <Content />
        </div>
      </details>
      <aside
        aria-labelledby="how-it-works-title"
        className="hidden rounded-xl border border-slate-200 bg-white p-5 lg:block"
      >
        <h2 id="how-it-works-title" className="mb-3 font-semibold text-slate-900">
          How it works
        </h2>
        <Content />
      </aside>
    </>
  );
}
