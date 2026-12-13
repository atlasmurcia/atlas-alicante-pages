const assert = require('node:assert/strict');
const { list } = require('../modules/team-goals-parent.js');

const context = { organizationId: 'org', clinicId: 'alicante' };
const values = {
  team_net_invoicing: 6370.5,
  team_traction_paid_sessions: 10,
  team_mbst_paid_sessions: 20,
  team_bomba_paid_sessions: 16,
  team_brains_paid_sessions: 0
};
const targets = {
  team_net_invoicing: 70000,
  team_traction_paid_sessions: 110,
  team_mbst_paid_sessions: 250,
  team_bomba_paid_sessions: 142.5,
  team_brains_paid_sessions: 0
};
const snapshot = { values, targets, notifications: [] };
const comparison = { period: '2026-12', clinics: { murcia: {} } };

const db = {
  from(table) {
    assert.equal(table, 'clinic_settings');
    const filters = {};
    return {
      select() { return this; },
      eq(key, value) { filters[key] = value; return this; },
      async maybeSingle() {
        assert.deepEqual(filters, { organization_id: 'org', clinic_id: 'alicante', section: 'other' });
        return { data: { payload: {
          team_goals: { periods: { '2026-12': { team_net_invoicing: { target: 70000 } } } },
          team_goals_murcia_comparison: comparison
        } } };
      }
    };
  },
  async rpc(name, payload) {
    assert.equal(name, 'atlas_objectives_alicante_snapshot');
    assert.deepEqual(payload, { p_organization_id: 'org', p_clinic_id: 'alicante', p_period: '2026-12-01' });
    return { data: snapshot };
  }
};

(async () => {
  const { clinic, comparison: remote, notices } = await list(db, context, { period: '2026-12' });
  assert.equal(clinic.metrics.team_bomba_paid_sessions.target, 142.5);
  assert.equal(clinic.metrics.team_bomba_paid_sessions.actual, 16);
  assert.equal(clinic.metrics.team_bomba_paid_sessions.explicit, false);
  assert.equal(clinic.metrics.team_net_invoicing.explicit, true);
  assert.equal(clinic.metrics.team_brains_paid_sessions.active, false);
  assert.equal(remote, comparison);
  assert.equal(notices, snapshot);
  await assert.rejects(list({ ...db, rpc: async () => ({ data: { values } }) }, context, { period: '2026-12' }),
    /El servidor no devolvió todos los objetivos/);
  console.log('team goals core: ok');
})().catch(error => { console.error(error); process.exitCode = 1; });
