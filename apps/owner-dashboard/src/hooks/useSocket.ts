import { useEffect, useRef, useState } from "react";
import { io, Socket } from "socket.io-client";

/**
 * One authenticated socket for the app's lifetime.
 *
 * Returned as state, not a ref, so consumers re-render once the connection exists
 * and can bind their listeners in an effect that actually fires.
 *
 * The backend's io.use() middleware rejects handshakes without a valid token, so
 * the socket is only opened once a session exists. `onReady` runs on every
 * (re)connect — put room joins there, otherwise a reconnect silently drops the
 * client out of its rooms and live updates stop arriving.
 */
export function useSocket(enabled: boolean, onReady?: (socket: Socket) => void): Socket | null {
  const [socket, setSocket] = useState<Socket | null>(null);
  const onReadyRef = useRef(onReady);

  // Keep the latest callback without forcing a reconnect when it changes identity.
  useEffect(() => {
    onReadyRef.current = onReady;
  }, [onReady]);

  useEffect(() => {
    if (!enabled) return;
    const token = localStorage.getItem("lg_token");
    if (!token) return;

    const s = io("/", { auth: { token } });
    s.on("connect", () => onReadyRef.current?.(s));
    setSocket(s);

    return () => {
      s.disconnect();
      setSocket(null);
    };
  }, [enabled]);

  return socket;
}
