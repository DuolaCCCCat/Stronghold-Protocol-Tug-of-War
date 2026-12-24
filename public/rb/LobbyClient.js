import { RB_MSG as M } from '../../shared/rb_protocol.js';

// The lobby is a separate document from the room. A dropped socket
// cancels its queue entry, so never show a stale timer after reconnect.
export function lobbyClient(connect, update, enter) {
  let ws, retry, stopped, profile;
  function send(type, data) {
    if (ws?.readyState !== 1) return false;
    ws.send(JSON.stringify({ ...data, type }));
    return true;
  }
  function start() {
    ws = connect();
    ws.onopen = () => {
      send(M.C2S_PRESENCE, profile);
      update({ online: true, error: '' });
    };
    ws.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      if (m.type === M.S2C_INVITE) update({ invite: m.id ? m : null });
      if (m.type === M.S2C_QUEUE) update({ since: m.searching ? Date.now() : null, invite: null });
      if (m.type === M.S2C_ERROR) update({ since: null, invite: null, error: m.message });
      if (m.type === M.S2C_ENTER_ROOM) {
        stopped = true;
        enter(m);
      }
    };
    ws.onclose = () => {
      if (stopped) return;
      update({ online: false, invite: null, since: null });
      retry = setTimeout(start, 1500);
    };
  }
  return {
    setProfile(next) {
      profile = next;
      if (!ws) start();
      else send(M.C2S_PRESENCE, next);
    },
    queue(enabled) { send(M.C2S_QUICK_MATCH, { enabled }); },
    respond(id, accept) {
      update({ invite: null });
      send(M.C2S_RESPOND, { id, accept });
    },
    close() {
      stopped = true;
      clearTimeout(retry);
      ws?.close();
    },
  };
}
