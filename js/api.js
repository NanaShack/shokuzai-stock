// GAS Web アプリとのやりとり。URL と合言葉はこの端末の localStorage にだけ保存する。

const CONFIG_KEY = 'shokuzai-stock:config';

export function getConfig() {
  try {
    const c = JSON.parse(localStorage.getItem(CONFIG_KEY) || 'null');
    return c && c.url && c.token ? c : null;
  } catch {
    return null;
  }
}

export function setConfig(url, token) {
  localStorage.setItem(CONFIG_KEY, JSON.stringify({ url: url.trim(), token: token.trim() }));
}

async function readJson(res) {
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const body = await res.json();
  if (!body.ok) throw new Error(body.error || 'error');
  return body;
}

/** 全シートを1回でまとめて取得する */
export async function loadAll(config = getConfig()) {
  if (!config) throw new Error('not configured');
  const url = config.url + (config.url.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(config.token) + '&t=' + Date.now();
  return readJson(await fetch(url, { method: 'GET', cache: 'no-store', redirect: 'follow' }));
}

/** 書き込み。text/plain で送ると CORS の事前確認が起きない */
export async function postOps(ops, config = getConfig()) {
  if (!config) throw new Error('not configured');
  const res = await fetch(config.url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ token: config.token, ops }),
    redirect: 'follow'
  });
  return readJson(res);
}
