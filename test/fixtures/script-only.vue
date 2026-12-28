<script lang="ts">
export const title: string = 'Example'
</script>

<script setup lang="ts">
import component from './script-import.js'
</script>

<template>
  <div>{{ title }} {{ component.data().msg }}</div>
</template>
