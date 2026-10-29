export type TutorMessage = {
  id: string;
  role: "user" | "model" | "tool";
  text: string;
  code?: string;
  language?: string;
  timestamp: number;
};
export type TutorState = {
  activeModel?: string;
  interactionStatus?: string;
  notice?: string;
  computer?: ComputerState;
  status: "STOPPED" | "CONNECTING" | "CONNECTED" | "ERROR";
  messages: TutorMessage[];
  sharing: boolean;
  sourceName: string;
  frames: number;
  microphone: boolean;
  folder: string;
  error: string | null;
  activity: { id: string; name: string; status: string; detail: string }[];
};
export type ComputerState = {
  enabled: boolean;
  windowId: string;
  windowName: string;
  lastFrame: string;
  approval: { id: string; description: string } | null;
  actions: { id: string; name: string; status: string; detail: string }[];
};
export type TutorAudio = {
  data?: string;
  mimeType?: string;
  interrupted?: boolean;
};
