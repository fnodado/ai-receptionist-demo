import type { Metadata } from "next";

import Link from "next/link";

import { Header } from "@/components/Header";

export const metadata: Metadata = { title: "Privacy notice · Sample Dental Clinic" };

export default function PrivacyPage() {
  return (
    <>
      <Header />
      <main className="mx-auto w-full max-w-2xl flex-1 space-y-4 px-4 py-6 text-sm leading-relaxed text-slate-800">
        <h2 className="text-lg font-semibold text-slate-900">Privacy notice</h2>
        <p>
          Sample Dental Clinic follows the Data Privacy Act of 2012 (Republic Act No. 10173). This notice explains what
          we collect when you chat with our virtual receptionist and send a booking request.
        </p>
        <h3 className="font-semibold text-slate-900">What we collect</h3>
        <p>
          Your full name, age, mobile number or email, the service, the dentist and time you picked, whether you are a
          new, regular or transferring patient, and any short note you add.
        </p>
        <h3 className="font-semibold text-slate-900">Why</h3>
        <ul className="list-disc space-y-1 pl-5">
          <li>To confirm your appointment and contact you about your visit.</li>
          <li>To book the right dentist and visit length (for example, a check-up before your first procedure).</li>
          <li>To make sure patients under 18 come with a parent or guardian.</li>
        </ul>
        <h3 className="font-semibold text-slate-900">How we keep it</h3>
        <p>
          Your details go to the clinic&apos;s private patient records, which only authorised clinic staff can open. We
          do not sell or share them. Please do not send medical details in the chat; the dentist will ask what is needed
          at your visit.
        </p>
        <h3 className="font-semibold text-slate-900">Your rights</h3>
        <p>
          You can ask to see, correct or delete your details, or withdraw your consent, at any time by emailing
          hello@sampledental.example or calling 0917 000 0000.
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
