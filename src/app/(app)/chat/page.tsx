"use client";

import { ChatBody } from "@/components/chat/ask-ledgerly";
import { PageHeader } from "@/components/page-header";

export default function ChatPage() {
  return (
    <div className="flex h-[calc(100dvh-10.5rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] min-h-80 max-w-3xl flex-col md:h-[calc(100dvh-8rem)]">
      <PageHeader title="Ask Ledgerly" meta={<span>Answers can be wrong. Check them against your records.</span>} />
      <div className="min-h-0 flex-1"><ChatBody /></div>
    </div>
  );
}
