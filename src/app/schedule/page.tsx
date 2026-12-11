import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import { Header } from "@/components/Header";
import { dayRangeMs } from "@/lib/availability-tool";
import { listBusy } from "@/lib/calendar-api";
import { clinicToday, dayBoard, shiftDate, type CellKind } from "@/lib/schedule";
import { isValidSession, STAFF_COOKIE } from "@/lib/staff-auth";

import { logout } from "./actions";

export const metadata: Metadata = {
  title: "Front-desk schedule · Sample Dental Clinic",
  robots: { index: false, follow: false },
};

const CELL: Record<CellKind, { cls: string; label: string }> = {
  off: { cls: "bg-slate-50 text-slate-300", label: "" },
  lunch: { cls: "bg-slate-100 text-slate-400", label: "Lunch" },
  open: { cls: "bg-white text-emerald-700", label: "Open" },
  clinic: { cls: "bg-slate-300 text-slate-700", label: "Booked" },
  chat: { cls: "bg-amber-200 text-amber-900 font-medium", label: "Chat request" },
  blocked: { cls: "bg-rose-100 text-rose-800", label: "Blocked" },
};

const LEGEND: CellKind[] = ["open", "clinic", "chat", "blocked", "lunch"];

type Props = { searchParams: Promise<{ date?: string }> };

export default function SchedulePage({ searchParams }: Props) {
  return (
    <>
      <Header active="schedule" />
      <main className="mx-auto w-full max-w-6xl flex-1 px-3 py-4 sm:px-4">
        <Suspense fallback={<p className="text-sm text-slate-500">Loading schedule…</p>}>
          <Board searchParams={searchParams} />
        </Suspense>
      </main>
    </>
  );
}

async function Board({ searchParams }: Props) {
  const { date: raw } = await searchParams;
  await connection(); // "today" is request-time data
  if (!isValidSession((await cookies()).get(STAFF_COOKIE)?.value)) redirect("/schedule/login");
  const today = clinicToday(new Date());
  const date = raw && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : today;
  const range = dayRangeMs(date);
  const events = range ? ((await listBusy(range.fromMs, range.untilMs)) ?? []) : [];
  const board = dayBoard(date, events);

  if (!board) {
    return (
      <p className="text-sm text-slate-700">
        That date isn&apos;t valid. <Link className="text-teal-800 underline" href="/schedule">Go to today</Link>
      </p>
    );
  }

  const label = new Date(`${date}T00:00:00Z`).toLocaleDateString("en-PH", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Front-desk schedule</h2>
          <p className="text-sm text-slate-600">{label}</p>
        </div>
        <nav className="flex gap-2 text-sm">
          <Link className="rounded border border-slate-300 px-3 py-1.5 hover:bg-slate-50" href={`/schedule?date=${shiftDate(date, -1)}`}>
            ← Prev
          </Link>
          <Link className="rounded border border-slate-300 px-3 py-1.5 hover:bg-slate-50" href={`/schedule?date=${today}`}>
            Today
          </Link>
          <Link className="rounded border border-slate-300 px-3 py-1.5 hover:bg-slate-50" href={`/schedule?date=${shiftDate(date, 1)}`}>
            Next →
          </Link>
          <Link className="rounded bg-teal-700 px-3 py-1.5 text-white hover:bg-teal-800" href={`/schedule?date=${date}`} prefetch={false}>
            Refresh
          </Link>
          <form action={logout}>
            <button type="submit" className="rounded border border-slate-300 px-3 py-1.5 text-slate-700 hover:bg-slate-50">
              Log out
            </button>
          </form>
        </nav>
      </div>

      <ul className="flex flex-wrap gap-3 text-xs text-slate-700">
        {LEGEND.map((k) => (
          <li key={k} className="flex items-center gap-1.5">
            <span className={`inline-block h-3 w-5 rounded-sm border border-slate-200 ${CELL[k].cls}`} />
            {k === "clinic" ? "Booked at the front desk" : k === "chat" ? "Request from the chat (unconfirmed)" : CELL[k].label}
          </li>
        ))}
      </ul>

      {board.columns.length === 0 ? (
        <p className="text-sm text-slate-700">No dentists on duty this day.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full min-w-[640px] border-collapse text-xs">
            <thead>
              <tr className="bg-teal-50 text-left">
                <th className="sticky left-0 w-14 bg-teal-50 px-2 py-2 font-medium text-slate-600">Time</th>
                {board.columns.map((c) => (
                  <th key={c.dentist} className="px-2 py-2 align-bottom">
                    <div className="font-semibold text-teal-900">{c.dentist}</div>
                    <div className="font-normal text-slate-600">{c.role}</div>
                    <div className="font-normal text-slate-500">{c.duty}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {board.times.map((t, i) => (
                <tr key={t} className="border-t border-slate-100">
                  <td className="sticky left-0 bg-white px-2 py-1.5 font-mono text-slate-500">{t}</td>
                  {board.columns.map((c) => {
                    const cell = CELL[c.cells[i]];
                    return (
                      <td key={c.dentist} className={`border-l border-slate-100 px-2 py-1.5 ${cell.cls}`}>
                        {cell.label}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-slate-500">
        Chat requests appear here as soon as the patient sends them. Staff confirm each one by phone, SMS or Viber.
      </p>
    </div>
  );
}
