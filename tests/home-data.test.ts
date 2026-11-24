import assert from 'node:assert/strict'
import test from 'node:test'
import { isWeatherLocation, preferencesKey, readPreferences } from '../app/data/preferences.ts'
import { externalUrl, selectRushEntries } from '../app/utils/rush.ts'
import { parseCurrentWeather } from '../app/utils/weather.ts'
import type { RushEntry } from '../app/data/models.ts'

test('preferences have no default weather location and restore the selected language and theme', () => {
  assert.deepEqual(readPreferences(), { language: 'ja', theme: 'light', weatherLocation: null })
  const expected = { language: 'en', theme: 'dark', weatherLocation: { name: 'Test place', latitude: 0, longitude: 0 } }
  const restored = readPreferences({
    getItem(key) {
      assert.equal(key, preferencesKey)
      return JSON.stringify(expected)
    },
  })
  assert.deepEqual(restored, expected)
})

test('invalid preferences and invalid coordinate ranges do not produce a weather location', () => {
  assert.equal(readPreferences({ getItem: () => 'invalid JSON' }).weatherLocation, null)
  assert.equal(isWeatherLocation({ name: 'Test place', latitude: 91, longitude: 0 }), false)
  assert.equal(isWeatherLocation({ name: 'Test place', latitude: 0, longitude: -181 }), false)
  assert.equal(isWeatherLocation({ name: ' ', latitude: 0, longitude: 0 }), false)
})

test('weather displays only valid readings with a recognized weather code', () => {
  assert.deepEqual(parseCurrentWeather({ current: { temperature_2m: 0.4, weather_code: 2 } }), { temperature: 0, kind: 'partlyCloudy' })
  assert.deepEqual(parseCurrentWeather({ current: { temperature_2m: -3.8, weather_code: 71 } }), { temperature: -4, kind: 'snow' })
  assert.equal(parseCurrentWeather({ current: { temperature_2m: null, weather_code: 0 } }), null)
  assert.equal(parseCurrentWeather({ current: { temperature_2m: 12, weather_code: 999 } }), null)
  assert.equal(parseCurrentWeather(null), null)
})

test('Rush search preserves saved order and supports more than 12 entries', () => {
  const entries: RushEntry[] = Array.from({ length: 15 }, (_, position) => ({
    id: String(position),
    name: 'App ' + position,
    kind: 'link',
    url: 'https://example.com',
    position,
  })).reverse()
  assert.equal(selectRushEntries(entries, '').length, 15)
  assert.deepEqual(selectRushEntries(entries, 'ＡＰＰ １２').map(entry => entry.position), [12])
  assert.equal(selectRushEntries(entries, '')[0]?.position, 0)
  assert.equal(entries[0]?.position, 14)
})

test('Rush links accept absolute HTTP(S) destinations without credentials', () => {
  assert.equal(externalUrl('https://example.com'), 'https://example.com/')
  assert.equal(externalUrl('http://localhost:3000'), 'http://localhost:3000/')
  assert.equal(externalUrl('https://user@example.com'), undefined)
  assert.equal(externalUrl('mailto:test@example.com'), undefined)
  assert.equal(externalUrl('/relative'), undefined)
})
