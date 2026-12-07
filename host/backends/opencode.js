import { chatInfo, sendChat, cancelChat } from "../opencode-chat.js";
import { OpenCode } from "@opencode/client";
import { Service } from "@opencode/client/service";

async function setModel(msg) {
  const info = await chatInfo();
  const model = info.models.find(
    (item) => item.id === msg.model?.id && item.providerID === msg.model?.providerID
  );
  if (!model) throw new Error("Seçilen OpenCode modeli kullanılamıyor.");
  const endpoint = await Service.ensure();
  const api = OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) });
  const variant = (model.variants || []).includes(msg.model?.variant) ? msg.model.variant : undefined;
  await api.session.switchModel({ sessionID: msg.sessionID, model: { id: model.id, providerID: model.providerID, variant } });
  return model;
}

export default {
  id: "opencode",
  label: "OpenCode",
  supportsModels: true,
  info: chatInfo,
  send: sendChat,
  cancel: cancelChat,
  setModel
};
