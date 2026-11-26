<script setup lang="ts">
import { Cloud, CloudFog, CloudLightning, CloudRain, CloudSnow, CloudSun, Sun } from '@lucide/vue'

import type { CurrentWeather } from '../utils/weather'

defineProps<{ place: string | null; current: CurrentWeather | null }>()
const { t } = usePreferences()
const icons = { clear: Sun, partlyCloudy: CloudSun, cloudy: Cloud, fog: CloudFog, rain: CloudRain, snow: CloudSnow, storm: CloudLightning }
</script>

<template>
  <div v-if="current && place" class="weather-readout">
    <div class="weather-condition">
      <component :is="icons[current.kind]" aria-hidden="true" />
      <span class="sr-only">{{ t(current.kind) }}</span>
      <span class="weather-temperature">{{ current.temperature }}°C</span>
      <span class="weather-place" :title="place">{{ place }}</span>
    </div>
    <div class="weather-credit">
      <a
        href="https://open-meteo.com/"
        target="_blank"
        rel="noopener noreferrer"
        :aria-label="t('weatherAttribution')"
      >Open-Meteo</a>
      <span aria-hidden="true"> · </span>
      <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a>
      <span class="sr-only"> {{ t('roundedTemperature') }}</span>
    </div>
  </div>
</template>
