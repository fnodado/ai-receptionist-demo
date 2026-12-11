import { Header } from "@/components/Header";
import { Chat } from "@/components/chat/Chat";

export default function Home() {
  return (
    <>
      <Header active="chat" />
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col px-3 py-4 sm:px-4">
        <Chat />
      </main>
    </>
  );
}
