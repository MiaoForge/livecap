import { NotificationProvider } from "./components/Notifications";
import { CaptionWindow } from "./features/captions/CaptionWindow";
import { Workspace } from "./features/workspace/Workspace";
import "./Client.css";

function ClientSurface() {
  return new URLSearchParams(location.search).get("window") === "captions" ? (
    <CaptionWindow />
  ) : (
    <Workspace />
  );
}

export default function Client() {
  return (
    <NotificationProvider>
      <ClientSurface />
    </NotificationProvider>
  );
}
