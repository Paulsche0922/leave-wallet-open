#!/usr/bin/env node
// 後端排程觸發工具：傳送與 Google Cloud Scheduler / Pub/Sub 完全一致之 CloudEvent 至 Functions Emulator 觸發 scheduledSyncCipRitualNotices（無須開啟任何前端頁面）
import { randomUUID } from 'node:crypto';

const PROJECT_ID = process.env.GCLOUD_PROJECT || 'demo-leave-wallet';
const FUNCTIONS_HOST = process.env.FUNCTIONS_EMULATOR_HOST || '127.0.0.1:5001';
const REGION = 'asia-east1';
const TOPIC = 'firebase-schedule-scheduledSyncCipRitualNotices';

export async function invokeScheduledRitualSync() {
  const nowIso = new Date().toISOString();
  const dataB64 = Buffer.from(JSON.stringify({ timestamp: nowIso }), 'utf8').toString('base64');
  const cloudEvent = {
    specversion: '1.0',
    id: randomUUID(),
    time: nowIso,
    type: 'google.cloud.pubsub.topic.v1.messagePublished',
    source: `//pubsub.googleapis.com/projects/${PROJECT_ID}/topics/${TOPIC}`,
    data: {
      message: {
        messageId: randomUUID(),
        publishTime: nowIso,
        data: dataB64,
        message_id: '1',
        publish_time: nowIso,
      },
      subscription: `projects/${PROJECT_ID}/subscriptions/emulator-sub-${TOPIC}`,
    },
  };

  const triggerKey = `${REGION}-scheduledSyncCipRitualNotices-0`;
  const url = `http://${FUNCTIONS_HOST}/functions/projects/${PROJECT_ID}/triggers/${triggerKey}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/cloudevents+json; charset=UTF-8' },
    body: JSON.stringify(cloudEvent),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Scheduled CloudEvent trigger HTTP ${res.status} (${triggerKey}): ${text}`);
  }
  return { status: res.status, triggerKey, body: text };
}

if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/')}`) {
  const out = await invokeScheduledRitualSync();
  console.log(`✓ 已透過後端排程 CloudEvent（${out.triggerKey}）完成執行 scheduledSyncCipRitualNotices（HTTP ${out.status}）`);
}
