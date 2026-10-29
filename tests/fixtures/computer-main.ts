import { app, BrowserWindow } from "electron";
import { ComputerBroker } from "../../src/main/computer/broker";
import { NativeDesktop } from "../../src/main/computer/native-client";

app.setPath("userData", process.env.COMPUTER_FIXTURE_DATA!);
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1000, height: 700 });
  await win.loadURL(process.env.COMPUTER_FIXTURE_URL!);
  const broker = new ComputerBroker(
    new NativeDesktop(process.env.COMPUTER_FIXTURE_HELPER!),
    () => {},
    (data) => {
      Object.assign(globalThis, { imageBytes: data.length });
    },
  );
  Object.assign(globalThis, {
    computer: broker,
    pendingAction: null,
    imageBytes: 0,
    window: win,
  });
  try {
    await broker.autoSelect();
  } catch {
    // Desktop window selection may vary in headless environments
  }
});
app.on("window-all-closed", () => app.quit());
