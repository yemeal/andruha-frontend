<script setup lang="ts">
import { onMounted, onUnmounted } from "vue";
import { keepFieldCaret } from "./ui/field-tab";

onMounted(() => document.addEventListener("keydown", keepFieldCaret, true));
onUnmounted(() =>
  document.removeEventListener("keydown", keepFieldCaret, true),
);
</script>

<template><RouterView /></template>
