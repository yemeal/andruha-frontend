<script setup lang="ts">
defineProps<{ own?: boolean }>();
</script>

<template>
  <div
    class="profile-card profile-skeleton ui-pending"
    role="status"
    aria-label="загружаем профиль"
  >
    <div class="pane-section profile-identity" aria-hidden="true">
      <div class="portrait" :class="{ 'home-head': own }">
        <div class="banner-picture"><span class="ui-skeleton" /></div>
        <div class="portrait-actions">
          <div class="portrait-photo">
            <span class="ui-skeleton avatar-skeleton" />
          </div>
        </div>
        <div class="portrait-text">
          <h2><span class="ui-skeleton name-skeleton" /></h2>
          <p class="peer-status">
            <span class="ui-skeleton presence-skeleton" />
          </p>
        </div>
      </div>
    </div>
    <div class="pane-section details" aria-hidden="true">
      <div v-for="i in own ? 2 : 1" :key="i" class="detail">
        <i class="ui-skeleton skeleton-mark" />
        <div class="loading-copy">
          <span class="ui-skeleton skeleton-label" />
          <span class="ui-skeleton preview-skeleton" />
        </div>
      </div>
    </div>
    <template v-if="own">
      <div class="pane-section menu" aria-hidden="true">
        <div v-for="i in 4" :key="i" class="row">
          <i class="ui-skeleton skeleton-mark" />
          <i class="ui-skeleton name-skeleton" />
          <i class="ui-skeleton skeleton-chevron" />
        </div>
      </div>
      <div class="pane-section last-action" aria-hidden="true">
        <div class="row">
          <i class="ui-skeleton skeleton-mark" />
          <i class="ui-skeleton name-skeleton" />
        </div>
      </div>
    </template>
  </div>
</template>
