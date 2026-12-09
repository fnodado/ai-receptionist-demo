import { Header } from "@/components/Header";
import { HowItWorks } from "@/components/HowItWorks";
import { Chat } from "@/components/chat/Chat";

export default function Home() {
  return (
    <>
      <Header />
      <main className="mx-auto grid w-full max-w-5xl flex-1 gap-4 px-3 py-4 sm:px-4 lg:grid-cols-[1fr_20rem] lg:items-start">
        <Chat />
        <HowItWorks />
      </main>
    </>
  );
}
