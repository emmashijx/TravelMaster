const travelMasterUrl = "https://emma.ey-cn.com/travelmaster/";
const bookingKinds = ["住宿", "交通", "门票"];
const supported = ["application/pdf", "image/png", "image/jpeg", "image/webp"];
const maxAttachmentBytes = 8 * 1024 * 1024;
const keys = { token: "travelmasterToken", trip: "travelmasterTrip" };

function userProperties() { return PropertiesService.getUserProperties(); }

function safeText(value) {
  return String(value || "").replace(/[&<>"']/g, character =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
}

function api(route, method, payload, token) {
  const response = UrlFetchApp.fetch(travelMasterUrl + "api/v1/gmail/" + route, {
    method: method || "get",
    contentType: "application/json",
    headers: token ? { Authorization: "Bearer " + token } : {},
    ...(payload ? { payload: JSON.stringify(payload) } : {}),
    muteHttpExceptions: true,
    followRedirects: false,
  });
  const status = response.getResponseCode();
  let body;
  try { body = JSON.parse(response.getContentText()); } catch (_) { body = null; }
  if (status >= 200 && status < 300 && body) return body;
  if (status === 401 && token) userProperties().deleteProperty(keys.token);
  throw new Error(body && body.message || "暂时无法连接 Travel Master，请稍后再试。");
}

function card(title) {
  return CardService.newCardBuilder().setHeader(CardService.newCardHeader().setTitle(title));
}
function text(value) { return CardService.newTextParagraph().setText(safeText(value)); }
function button(label, name, parameters) {
  const action = CardService.newAction().setFunctionName(name);
  if (parameters) action.setParameters(parameters);
  return CardService.newTextButton().setText(label).setOnClickAction(action);
}
function openWeb() {
  return CardService.newTextButton().setText("打开 Travel Master")
    .setOpenLink(CardService.newOpenLink().setUrl(travelMasterUrl));
}
function singleInput(event, name) {
  return allInputs(event, name)[0] || "";
}
function allInputs(event, name) {
  const fields = event.commonEventObject && event.commonEventObject.formInputs || {};
  return fields[name] && fields[name].stringInputs && fields[name].stringInputs.value || [];
}
function actionParams(event) { return event.commonEventObject && event.commonEventObject.parameters || {}; }
function update(next) {
  return CardService.newActionResponseBuilder().setNavigation(CardService.newNavigation().updateCard(next)).build();
}
function failure(error) {
  if (!userProperties().getProperty(keys.token)) return update(pairCard(error.message));
  return update(card("导入票据").addSection(CardService.newCardSection().addWidget(text(error.message))
    .addWidget(button("返回", "restartImport")).addWidget(openWeb())).build());
}

function pairCard(message) {
  const section = CardService.newCardSection();
  if (message) section.addWidget(text(message));
  section.addWidget(text("在 Travel Master 的「导入票据」里生成配对码，然后粘贴到下方。"))
    .addWidget(CardService.newTextInput().setFieldName("pairing").setTitle("配对码"))
    .addWidget(button("连接 Travel Master", "pairTravelMaster")).addWidget(openWeb());
  return card("连接 Travel Master").addSection(section).build();
}

function connectedCard(inMessage) {
  const section = CardService.newCardSection().addWidget(text(inMessage
    ? "选择这封邮件中的票据，先预览再关联预订。"
    : "打开一封预订邮件，即可导入正文和所选附件。"));
  if (inMessage) section.addWidget(button("导入 Travel Master", "startImport"));
  section.addWidget(openWeb()).addWidget(button("清除本机连接", "forgetTravelMaster"));
  return card("Travel Master").addSection(section).build();
}

function travelMasterHome() {
  return userProperties().getProperty(keys.token) ? connectedCard(false) : pairCard();
}
function travelMasterMessage() {
  return userProperties().getProperty(keys.token) ? connectedCard(true) : pairCard();
}
function restartImport(event) {
  return update(event.gmail && event.gmail.messageId ? travelMasterMessage() : travelMasterHome());
}
function pairTravelMaster(event) {
  try {
    const code = singleInput(event, "pairing").trim();
    if (!/^[\w-]{24}$/.test(code)) throw new Error("请粘贴 Travel Master 生成的完整配对码。");
    const response = api("exchange", "post", { code });
    userProperties().setProperty(keys.token, response.token);
    return restartImport(event);
  } catch (error) { return update(pairCard(error.message)); }
}
function forgetTravelMaster() {
  userProperties().deleteProperty(keys.token).deleteProperty(keys.trip);
  return update(pairCard());
}

function currentMessage(event) {
  const context = event.gmail || event.messageMetadata;
  if (!context || !context.accessToken || !context.messageId) throw new Error("请先打开一封要导入的邮件。");
  GmailApp.setCurrentMessageAccessToken(context.accessToken);
  return GmailApp.getMessageById(context.messageId);
}

function attachmentChoices(mail) {
  return mail.getAttachments({ includeInlineImages: false, includeAttachments: true }).flatMap((blob, index) => {
    const mime = blob.getContentType().split(";")[0].toLowerCase();
    return supported.includes(mime) ? [{ blob, index, mime }] : [];
  });
}

function startImport(event) {
  try {
    const token = userProperties().getProperty(keys.token);
    const trips = api("trips", "get", null, token);
    if (!trips.length) throw new Error("没有可编辑的旅行。请先在 Travel Master 创建或加入旅行。");
    const preferred = userProperties().getProperty(keys.trip);
    const pickTrip = CardService.newSelectionInput().setFieldName("trip").setTitle("旅行")
      .setType(CardService.SelectionInputType.DROPDOWN);
    const selectedTrip = trips.some(trip => trip.id === preferred) ? preferred : trips[0].id;
    for (const trip of trips) pickTrip.addItem(trip.name + " · " + trip.startDate, trip.id, trip.id === selectedTrip);
    const section = CardService.newCardSection().addWidget(pickTrip);
    const choices = attachmentChoices(currentMessage(event));
    if (choices.length) {
      const picker = CardService.newSelectionInput().setFieldName("attachments").setTitle("选择要导入的附件")
        .setType(CardService.SelectionInputType.CHECK_BOX);
      for (const { blob, index } of choices) picker.addItem(blob.getName() || "附件", String(index), choices.length === 1 && blob.getSize() <= maxAttachmentBytes);
      section.addWidget(picker);
    }
    section.addWidget(text("邮件正文用于识别。预览后可以关联已有预约，或新建预约并保存所选附件。"))
      .addWidget(button("预览识别结果", "previewImport"));
    return update(card("选择票据来源").addSection(section).build());
  } catch (error) { return failure(error); }
}

function previewImport(event) {
  try {
    const token = userProperties().getProperty(keys.token);
    const trip = singleInput(event, "trip");
    if (!trip) throw new Error("请选择这张票据所属的旅行。");
    const bookingPath = "trips/" + encodeURIComponent(trip);
    const bookings = api(bookingPath + "/bookings", "get", null, token);
    const mail = currentMessage(event);
    const chosen = new Set(allInputs(event, "attachments"));
    const attachments = attachmentChoices(mail).filter(item => chosen.has(String(item.index)));
    if (attachments.length > 3 || attachments.reduce((sum, item) => sum + item.blob.getSize(), 0) > maxAttachmentBytes) {
      throw new Error("一次可导入 3 个附件，合计不超过 8 MB。");
    }
    const files = attachments.map(({ blob, mime }) => ({
      name: (blob.getName() || "附件").slice(0, 180), mime, data: Utilities.base64Encode(blob.getBytes()),
    }));
    const source = (mail.getSubject() + "\n" + mail.getPlainBody()).slice(0, 12000);
    const draft = api(bookingPath + "/drafts", "post", { messageId: mail.getId(), text: source, files }, token);
    userProperties().setProperty(keys.trip, trip);
    return update(previewCard(trip, draft, bookings));
  } catch (error) { return failure(error); }
}

const receiptFieldLabels = {
  title: "票据名称", order: "订单号", date: "日期（年-月-日）", endDate: "结束日期（年-月-日）",
  time: "时间（时:分）", amount: "金额", currency: "币种", category: "分类",
};

function previewCard(trip, draft, bookings) {
  const section = CardService.newCardSection();
  if (draft.recognition === "manual") section.addWidget(text("没有识别到足够信息，可以手动填写。"));
  if (draft.duplicateId) section.addWidget(text("旅行里有相似凭证，请先核对。"));
  if (draft.files.length) section.addWidget(text("附件 · " + draft.files.map(file => file.name).join("、")));
  if (bookings.length) {
    const visible = bookings.slice(0, 100);
    const recommended = bookings.find(item => item.id === draft.suggestedActivityId);
    if (recommended && !visible.includes(recommended)) visible.unshift(recommended);
    const pick = CardService.newSelectionInput().setFieldName("booking").setTitle("关联已有预约")
      .setType(CardService.SelectionInputType.DROPDOWN);
    pick.addItem("请选择预约", "none", !recommended);
    for (const item of visible) pick.addItem(item.date + " · " + item.title + (item.order ? " · " + item.order : ""),
      item.id, item.id === draft.suggestedActivityId);
    section.addWidget(pick);
  }
  for (const key of Object.keys(receiptFieldLabels)) {
    section.addWidget(CardService.newTextInput().setFieldName(key).setTitle(receiptFieldLabels[key]).setValue(draft.fields[key]));
  }
  const payment = CardService.newSelectionInput().setFieldName("payment").setTitle("付款状态")
    .setType(CardService.SelectionInputType.DROPDOWN);
  for (const [key, label] of [["unknown", "待核实"], ["due", "待付款"], ["paid", "已付款"]]) {
    payment.addItem(label, key, draft.fields.payment === key);
  }
  section.addWidget(payment);
  if (bookings.length) section.addWidget(button("确认关联", "confirmImport", { trip, receipt: draft.id }));
  const type = CardService.newSelectionInput().setFieldName("bookingKind").setTitle("新建预约的类型")
    .setType(CardService.SelectionInputType.DROPDOWN);
  type.addItem("请选择类型", "none", !bookingKinds.includes(draft.fields.category));
  for (const kind of bookingKinds) type.addItem(kind, kind, draft.fields.category === kind);
  section.addWidget(type).addWidget(button("新建预约并保存凭证", "confirmImport", { trip, receipt: draft.id, mode: "create" }));
  section.addWidget(openWeb());
  return card("预览识别结果").addSection(section).build();
}

function confirmImport(event) {
  try {
    const token = userProperties().getProperty(keys.token);
    const params = actionParams(event);
    const creating = params.mode === "create";
    const booking = singleInput(event, "booking");
    const kind = singleInput(event, "bookingKind");
    if (creating && !bookingKinds.includes(kind)) throw new Error("请先选择新建预约的类型。");
    if (!creating && (!booking || booking === "none")) throw new Error("请先选择要关联的预约。");
    const fields = {};
    for (const key of Object.keys(receiptFieldLabels)) fields[key] = singleInput(event, key).trim();
    fields.currency = fields.currency.toUpperCase();
    fields.payment = singleInput(event, "payment") || "unknown";
    api("trips/" + encodeURIComponent(params.trip) + "/drafts/" + encodeURIComponent(params.receipt) + "/confirm", "post",
      { activityId: creating ? null : booking, fields, recordExpense: false, ...(creating ? { newBooking: kind } : {}) }, token);
    return update(card(creating ? "预约与凭证已保存" : "凭证已关联").addSection(CardService.newCardSection()
      .addWidget(text("可在 Travel Master 查看凭证或确认支出。")).addWidget(openWeb())).build());
  } catch (error) {
    if (!userProperties().getProperty(keys.token)) return failure(error);
    return CardService.newActionResponseBuilder().setNotification(CardService.newNotification().setText(error.message)).build();
  }
}
