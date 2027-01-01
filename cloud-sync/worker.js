const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400"
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}

function hex(buffer) {
  return [...new Uint8Array(buffer)].map(b => b.toString(16).padStart(2, "0")).join("");
}

async function hmac(keyBytes, message) {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
}

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function validateMaxInitData(initData, botToken) {
  if (typeof initData !== "string" || !initData || initData.length > 20000) {
    throw new Error("Нет данных авторизации MAX");
  }

  // MAX передаёт подписанные параметры внутри WebAppData.
  // Внешние WebAppPlatform/WebAppVersion не входят в подпись.
  const launch = new URLSearchParams(initData);
  const launchEntries = [...launch.entries()];
  if (launchEntries.length !== new Set(launchEntries.map(([key]) => key)).size) {
    throw new Error("Повторяющиеся параметры запуска MAX");
  }
  const webAppData = launch.get("WebAppData");
  if (!webAppData) throw new Error("В данных запуска MAX отсутствует WebAppData");

  // WebAppData — отдельная URL-кодированная строка параметров.
  const params = new URLSearchParams(webAppData);
  const all = [...params.entries()];
  if (all.length !== new Set(all.map(([key]) => key)).size) {
    throw new Error("Повторяющиеся параметры WebAppData");
  }

  const suppliedHash = params.get("hash");
  const userRaw = params.get("user");
  const authDateRaw = params.get("auth_date");
  const authDate = Number(authDateRaw);
  if (!suppliedHash || !userRaw || !Number.isInteger(authDate)) {
    throw new Error("Неполные данные авторизации MAX");
  }

  const now = Math.floor(Date.now() / 1000);
  if (authDate > now + 300 || now - authDate > 3600) {
    throw new Error("Срок действия авторизации MAX истёк. Закройте и снова откройте каталог.");
  }

  const dataCheckString = all
    .filter(([key]) => key !== "hash")
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([key, value]) => key + "=" + value)
    .join("\n");

  const secretKey = await hmac(new TextEncoder().encode("WebAppData"), botToken);
  const calculatedHash = hex(await hmac(secretKey, dataCheckString));
  if (!safeEqual(calculatedHash, suppliedHash.toLowerCase())) {
    throw new Error("Не удалось подтвердить аккаунт MAX");
  }

  let user;
  try { user = JSON.parse(userRaw); } catch {
    throw new Error("Некорректные данные пользователя MAX");
  }
  if (!user || (typeof user.id !== "number" && typeof user.id !== "string")) {
    throw new Error("В авторизации MAX отсутствует ID пользователя");
  }
  return String(user.id);
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
    if (request.method !== "POST") return json({ error: "Используйте POST" }, 405);
    if (!env.DB || !env.MAX_BOT_TOKEN) return json({ error: "Сервер не настроен: проверьте D1 и секрет MAX_BOT_TOKEN" }, 503);

    let body;
    try { body = await request.json(); } catch { return json({ error: "Некорректный JSON" }, 400); }

    try {
      const userId = await validateMaxInitData(body.initData, env.MAX_BOT_TOKEN);
      if (body.action === "load") {
        const row = await env.DB.prepare("SELECT payload, updated_at FROM user_data WHERE user_id = ?").bind(userId).first();
        return json({ ok: true, data: row ? JSON.parse(row.payload) : null, updatedAt: row?.updated_at || null });
      }
      if (body.action === "save") {
        const payload = body.data;
        if (!payload || typeof payload !== "object" || Array.isArray(payload)) return json({ error: "Нет данных для сохранения" }, 400);
        const serialized = JSON.stringify(payload);
        if (serialized.length > 150000) return json({ error: "Слишком большой объём данных" }, 413);
        const updatedAt = new Date().toISOString();
        await env.DB.prepare(
          "INSERT INTO user_data (user_id, payload, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at"
        ).bind(userId, serialized, updatedAt).run();
        return json({ ok: true, updatedAt });
      }
      return json({ error: "Неизвестное действие" }, 400);
    } catch (error) {
      return json({ error: error?.message || "Ошибка сервера" }, 401);
    }
  }
};
