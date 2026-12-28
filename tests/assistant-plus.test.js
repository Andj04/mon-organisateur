import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayProgressIn, projectProgress } from '../js/actions.js';
import { normalizeActions } from '../js/ai-parse.js';
import { mergeData } from '../js/merge.js';

const T = '2026-12-28';
const start = new Date(2026, 11, 28).getTime();

test('progression du jour : seulement ce qui était prévu aujourd\'hui ou en retard', () => {
  const tasks = [
    { id: 'a', due: T, done: true }, // prévue aujourd'hui, faite aujourd'hui
    { id: 'b', due: '2026-12-20', done: true }, // en retard, faite aujourd'hui
    { id: 'c', due: '2027-01-10', done: true }, // prévue plus tard, faite aujourd'hui : ne compte pas
    { id: 'd', due: '2026-11-02', done: true }, // faite il y a longtemps : ne compte pas
    { id: 'e', due: T, done: false }, // à faire aujourd'hui
    { id: 'f', due: '2026-12-26', done: false }, // en retard
    { id: 'g', due: '2027-01-02', done: false }, // plus tard
    { id: 'h', due: null, done: false }, // sans date
  ];
  const log = [
    { taskId: 'd', at: start - 50 * 86400000, due: '2026-11-02' },
    { taskId: 'a', at: start + 3600e3, due: T },
    { taskId: 'b', at: start + 7200e3, due: '2026-12-20' },
    { taskId: 'c', at: start + 9000e3, due: '2027-01-10' },
  ];
  assert.deepEqual(dayProgressIn(tasks, log, T, start), { done: 2, total: 4 });
});

test('avancement d\'un projet : les tâches terminées depuis plus de 7 jours sortent du compte', () => {
  const now = start;
  const tasks = [
    { projectId: 'p', done: true, doneAt: now - 2 * 86400000 },
    { projectId: 'p', done: true, doneAt: now - 40 * 86400000 },
    { projectId: 'p', done: false },
    { projectId: 'p', done: false },
    { projectId: 'q', done: false },
  ];
  assert.deepEqual(projectProgress('p', tasks, now), { done: 1, total: 3 });
});

test('actions de l\'assistant : modifier, cocher, supprimer, créer', () => {
  const projects = [{ id: 'pfe', name: 'PFE' }];
  const refs = { t1: 'task-1', t2: 'task-2', e1: 'ev-1', g1: 'goal-1' };
  const acts = normalizeActions([
    { type: 'update_task', ref: 't1', due: '2026-12-30', time: '09:00', project: 'pfe' },
    { type: 'update_task', ref: 't9', due: '2026-12-30' }, // repère inconnu
    { type: 'update_task', ref: 't2' }, // rien à changer
    { type: 'complete_task', ref: 'T2' },
    { type: 'delete_event', ref: 'e1' },
    { type: 'delete_task', ref: 'e1' }, // mauvais type de repère
    { type: 'add_project', name: 'pfe' }, // existe déjà
    { type: 'add_project', name: 'Voyage', domain: 'perso' },
    { type: 'add_goal', title: 'Courir 10 km', milestones: ['5 km', '', '10 km'], projects: ['PFE', 'Inconnu'], deadline: 'bientôt' },
    { type: 'add_habit', title: 'Sport', days: [1, 3, 9, 3] },
    { type: 'add_followup', person: 'Mme Dupont', subject: 'Convention', kind: 'relancer', remindOn: '2027-01-05' },
    { type: 'add_idea', text: 'Atelier IA' },
    { type: 'complete_milestone', ref: 'g1', milestone: '5 km' },
  ], projects, refs);
  assert.deepEqual(acts.map((a) => a.type), ['update_task', 'complete_task', 'delete_event', 'project', 'goal', 'habit', 'followup', 'idea', 'complete_milestone']);
  assert.deepEqual(acts[0], { type: 'update_task', id: 'task-1', patch: { due: '2026-12-30', time: '09:00', projectId: 'pfe' } });
  assert.equal(acts[3].domain, 'Perso');
  assert.deepEqual([acts[4].milestones, acts[4].projectIds, acts[4].deadline], [['5 km', '10 km'], ['pfe'], null]);
  assert.deepEqual(acts[5].days, [1, 3]);
});

test('conversations : les messages ajoutés sur deux appareils sont tous gardés, les épinglées restent', () => {
  const m = (id, at) => ({ id, role: 'user', text: id, at });
  const a = { savedAt: 2, deleted: {}, chats: [{ id: 'c', title: 'X', updatedAt: 5, messages: [m('1', 1), m('2', 2), m('a3', 3)] }] };
  const b = { savedAt: 1, deleted: {}, chats: [{ id: 'c', title: 'X', updatedAt: 6, messages: [m('1', 1), m('2', 2), m('b4', 4)] }] };
  const out = mergeData(a, b);
  assert.deepEqual(out.chats[0].messages.map((x) => x.id), ['1', '2', 'a3', 'b4']);

  const many = Array.from({ length: 105 }, (_, i) => ({ id: 'k' + i, updatedAt: 1000 + i, messages: [] }));
  many[0].pinned = true; // la plus ancienne, mais épinglée
  const kept = mergeData({ savedAt: 1, deleted: {}, chats: many }, { savedAt: 0, deleted: {}, chats: [] }).chats;
  assert.equal(kept.length, 101);
  assert.ok(kept.some((c) => c.id === 'k0'));
  assert.ok(!kept.some((c) => c.id === 'k1'));
});

import { mergeSeen } from '../js/merge.js';
test('mails « Vu » : réunis entre appareils, oubliés après 60 jours', () => {
  const now = Date.UTC(2026, 11, 28);
  const out = mergeSeen({ a: now - 1000, old: now - 70 * 86400000 }, { a: now - 5000, b: now - 2000 }, now);
  assert.deepEqual(out, { a: now - 1000, b: now - 2000 });
});
