import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { Header } from "@/components/Header";
import { DEMO_STAFF_PASSWORD, usingDemoPassword } from "@/lib/staff-auth";

import { LoginForm } from "./LoginForm";

export const metadata: Metadata = {
  title: "Staff login · Sample Dental Clinic",
  robots: { index: false, follow: false },
};

export default function StaffLoginPage() {
  return (
    <>
      <Header active="schedule" />
      <main className="mx-auto w-full max-w-sm flex-1 space-y-4 px-4 py-8">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Staff login</h2>
          <p className="text-sm text-slate-600">The front-desk schedule is for clinic staff only.</p>
        </div>
        <Suspense fallback={null}>
          <Form />
        </Suspense>
      </main>
    </>
  );
}

async function Form() {
  await connection(); // env is read at request time
  return <LoginForm hint={usingDemoPassword() ? DEMO_STAFF_PASSWORD : null} />;
}
