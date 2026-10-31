// Exact conversational turns only. "Hi, explain Redis" must still reach the model.
export function conversationalReply(message: string): string | undefined {
  const text = message
    .trim()
    .toLowerCase()
    .replace(/[!.?,…]+$/g, "")
    .trim();
  if (
    /^(?:hi+|hello|hey|hello there|hey there|good (?:morning|afternoon|evening))$/.test(
      text,
    )
  )
    return /^(?:hello|good)/.test(text) ? "Hello!" : "Hi!";
  if (
    /^(?:thanks|thank you|thanks a lot|thank you so much|thank you very much|many thanks)$/.test(
      text,
    )
  )
    return "You're welcome!";
  if (/^(?:ok|okay|got it|understood)$/.test(text)) return "Got it.";
  if (/^(?:how are you|how are you doing|how's it going)$/.test(text))
    return "I'm here and ready to help.";
  if (/^(?:nice to meet you|pleased to meet you)$/.test(text))
    return "Nice to meet you too!";
  if (/^(?:bye|goodbye|see you)$/.test(text)) return "See you!";
}
