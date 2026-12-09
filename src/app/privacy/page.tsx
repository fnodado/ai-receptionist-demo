import type { Metadata } from "next";

import Link from "next/link";

import { Header } from "@/components/Header";

export const metadata: Metadata = { title: "Privacy notice · Bayside Dental Studio" };

export default function PrivacyPage() {
  return (
    <>
      <Header />
      <main className="mx-auto w-full max-w-2xl flex-1 space-y-4 px-4 py-6 text-sm leading-relaxed text-slate-800">
        <h2 className="text-lg font-semibold text-slate-900">Privacy notice</h2>
        <p>
          Bayside Dental Studio follows the Data Privacy Act of 2012 (Republic Act No. 10173). This notice explains what
          we collect when you chat with our virtual receptionist or claim a free check-up.
        </p>
        <h3 className="font-semibold text-slate-900">What we collect</h3>
        <p>Your full name, mobile number, email, preferred day and time, and any short note you add.</p>
        <h3 className="font-semibold text-slate-900">Why</h3>
        <ul className="list-disc space-y-1 pl-5">
          <li>To confirm your appointment and contact you about your visit.</li>
          <li>To check that each person claims the free first check-up only once.</li>
          <li>To send clinic news and offers, only if you ticked the optional marketing box.</li>
        </ul>
        <h3 className="font-semibold text-slate-900">How we keep it</h3>
        <p>
          Your details go to the clinic&apos;s private patient records, which only authorised clinic staff can open. We
          do not sell or share them. Please do not send medical details in the chat; the dentist will ask what is needed
          at your visit.
        </p>
        <h3 className="font-semibold text-slate-900">Your rights</h3>
        <p>
          You can ask to see, correct or delete your details, or withdraw your consent (including for marketing), at
          any time by emailing hello@example.com or calling 0917-000-0000.
        </p>
        <p>
          <Link href="/" className="font-medium text-teal-800 underline">
            Back to the chat
          </Link>
        </p>
      </main>
    </>
  );
}
