import Link from "next/link";

type Tab = "chat" | "schedule";

const TABS: { id: Tab; href: string; label: string }[] = [
  { id: "chat", href: "/", label: "Patient chat" },
  { id: "schedule", href: "/schedule", label: "Front desk" },
];

/** `active` highlights a tab. The Front desk tab is for the demo; a real clinic puts it behind staff login. */
export function Header({ active }: { active?: Tab }) {
  return (
    <header className="border-b border-teal-100 bg-white">
      <div className="mx-auto flex max-w-6xl flex-wrap items-end justify-between gap-2 px-4 pt-3">
        <div className="pb-3">
          <h1 className="text-lg font-semibold text-teal-900">Sample Dental Clinic</h1>
          <p className="text-sm text-slate-600">Virtual receptionist</p>
        </div>
        <nav aria-label="Views" className="flex gap-1 text-sm">
          {TABS.map((t) => {
            const on = t.id === active;
            return (
              <Link
                key={t.id}
                href={t.href}
                aria-current={on ? "page" : undefined}
                className={`rounded-t-md border-b-2 px-3 py-2 font-medium ${
                  on ? "border-teal-700 text-teal-900" : "border-transparent text-slate-500 hover:text-teal-800"
                }`}
              >
                {t.label}
              </Link>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
