<template>
  <el-container style="height:100vh">
    <el-header class="app-header">
      <div class="header-left">
        <span style="font-size:22px">🌐</span>
        <span class="app-title">测智慧</span>
      </div>
      <div class="header-nav">
        <span class="nav-title">三区三线空间分析</span>
      </div>
      <div class="header-right">
        <span class="user-badge">用户</span>
      </div>
    </el-header>
    <el-main class="app-main">
      <router-view />
    </el-main>
  </el-container>
</template>

<script setup lang="ts">
</script>

<style scoped>
.app-header {
  background: linear-gradient(135deg, #1a1a2e 0%, #16213e 100%);
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 24px;
  height: 60px;
  flex-shrink: 0;
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.15);
  z-index: 100;
}

.header-left {
  display: flex;
  align-items: center;
  gap: 10px;
}

.app-title {
  font-size: 18px;
  font-weight: 700;
  letter-spacing: 1px;
  color: #fff;
}

.header-nav {
  display: flex;
  align-items: center;
  flex-shrink: 1;
}

.nav-title {
  font-size: 14px;
  color: rgba(255, 255, 255, 0.6);
}

.header-right {
  flex-shrink: 0;
}

.user-badge {
  color: rgba(255, 255, 255, 0.7);
  font-size: 14px;
}

.app-main {
  padding: 0;
  overflow: hidden;
  height: calc(100vh - 60px);
}
</style>
