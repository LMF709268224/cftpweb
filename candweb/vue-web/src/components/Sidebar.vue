<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue"
import { RouterLink, useRoute } from "vue-router"
import { Award, BookOpen, ChevronUp, ClipboardList, Crown, FileCheck2, GraduationCap, Home, Languages, LayoutDashboard, Loader2, LogOut, Menu, MessageSquare, Package, Settings, ShoppingBag, X } from "lucide-vue-next"
import { apiClient } from "@/lib/apiClient"
import { clearAuthSession } from "@/lib/authStorage"
import { fetchUnreadCount, getCachedUnreadCount, onUnreadCountChanged } from "@/lib/unreadCountCache"
import { fetchActionableCredentialCount, getCachedActionableCredentialCount, onActionableCredentialCountChanged } from "@/lib/actionableCredentialCountCache"
import { useTranslation } from "@/lib/language"
import { initializeSidebarCollapse, useSidebarCollapse } from "@/lib/sidebar"
import { useBodyScrollLock } from "@/lib/bodyScrollLock"
import { preloadCandidateRoute } from "@/router"
import { useUser } from "@/lib/user"
import { usePolling } from "@/lib/polling"
import brandLogo from "@/assets/favicon.png"

const { t, lang, changeLanguage } = useTranslation()
const { currentUser } = useUser()
const { isSidebarCollapsed } = useSidebarCollapse()
const route = useRoute()
const userName = ref(t.value.common.user)
const userEmail = computed(() => currentUser.value?.email || "")
const unreadCount = ref(0)
const actionableCredentialCount = ref(0)
const menuOpen = ref(false)
const mobileMenuOpen = ref(false)
useBodyScrollLock(() => mobileMenuOpen.value)
const logoutLoading = ref(false)
const menuContainer = ref<HTMLElement | null>(null)
let stopUnreadCountListener: (() => void) | null = null
let stopActionableCredentialListener: (() => void) | null = null
let initialBadgeTimer: number | null = null

const navRouteGroups: Record<string, string[]> = {
  "/dashboard": ["/dashboard"],
  "/certifications": [
    "/certifications",
    "/courses",
  ],
  "/my-certifications": ["/my-certifications", "/pdf-preview/lessons", "/video-preview/lessons"],
  "/exams": ["/exams"],
  "/resource-packs": [
    "/resource-packs",
    "/resource-pack-files",
    "/pdf-preview/resources",
    "/video-preview/resource-pack-files",
  ],
  "/credentials": ["/credentials"],
  "/certificates": ["/certificates"],
  "/membership": ["/membership"],
  "/orders": ["/orders", "/invoice-redirect"],
  "/messages": ["/messages"],
}

function badgeCountLabel(count: number) {
  return String(Math.min(Math.max(Math.trunc(count), 0), 99))
}

function isNavItemActive(href: string) {
  const currentPath = route.path
  
  const inDetail = currentPath.startsWith("/certifications/") || currentPath.startsWith("/courses/")
  if (href === "/certifications" && inDetail) return false
  if (href === "/my-certifications" && inDetail) return true

  const groups = navRouteGroups[href] || [href]

  return groups.some((group) => {
    if (group === "/") return currentPath === "/"
    return currentPath === group || currentPath.startsWith(`${group}/`)
  })
}

const navItems = computed(() => [
  { href: "/dashboard", label: t.value.sidebar.home, group: "" },
  { href: "/certifications", label: t.value.sidebar.courses, group: t.value.sidebar.groupLearning },
  { href: "/my-certifications", label: t.value.sidebar.myCertifications, group: t.value.sidebar.groupLearning },
  { href: "/exams", label: t.value.sidebar.exams, group: t.value.sidebar.groupLearning },
  { href: "/resource-packs", label: t.value.sidebar.resourcePacks, group: t.value.sidebar.groupLearning },
  { href: "/credentials", label: t.value.sidebar.credentials, group: t.value.sidebar.groupLearning },
  { href: "/certificates", label: t.value.sidebar.certificates, group: t.value.sidebar.groupMine },
  { href: "/membership", label: t.value.sidebar.membership, group: t.value.sidebar.groupMine },
  { href: "/orders", label: t.value.sidebar.orders, group: t.value.sidebar.groupMine },
  { href: "/messages", label: t.value.sidebar.messages, group: t.value.sidebar.groupMine, badge: unreadCount.value > 0 ? badgeCountLabel(unreadCount.value) : undefined },
  { href: "/settings", label: t.value.settings.title, group: t.value.sidebar.groupMine },
])

const navIconByHref = {
  "/dashboard": LayoutDashboard,
  "/certifications": GraduationCap,
  "/my-certifications": BookOpen,
  "/exams": ClipboardList,
  "/resource-packs": Package,
  "/credentials": FileCheck2,
  "/certificates": Award,
  "/membership": Crown,
  "/orders": ShoppingBag,
  "/messages": MessageSquare,
  "/settings": Settings,
}

function navIconFor(href: string) {
  return navIconByHref[href as keyof typeof navIconByHref] || Home
}

function updateName() {
  userName.value = localStorage.getItem("user_name") || t.value.common.user
}

function handlePointerDown(event: PointerEvent) {
  if (!menuOpen.value) return
  const target = event.target as Node | null
  if (target && menuContainer.value?.contains(target)) return
  menuOpen.value = false
}

function openMobileSidebar() {
  mobileMenuOpen.value = true
}

const unreadCountPolling = usePolling(async () => {
  const [nextUnreadCount, nextActionableCount] = await Promise.all([
    fetchUnreadCount(true),
    fetchActionableCredentialCount(true),
  ])
  unreadCount.value = nextUnreadCount
  actionableCredentialCount.value = nextActionableCount
})

async function loadInitialBadgeCounts() {
  try {
    const [nextUnreadCount, nextActionableCount] = await Promise.all([
      getCachedUnreadCount(),
      getCachedActionableCredentialCount(),
    ])
    unreadCount.value = nextUnreadCount
    actionableCredentialCount.value = nextActionableCount
  } catch {
    // Sidebar badges are non-critical and must not delay the current page.
  }
}

onMounted(() => {
  initializeSidebarCollapse()
  updateName()
  window.addEventListener("open-mobile-sidebar", openMobileSidebar)
  window.addEventListener("storage", updateName)
  window.addEventListener("pointerdown", handlePointerDown)
  stopUnreadCountListener = onUnreadCountChanged((value: number) => {
    unreadCount.value = value
  })
  stopActionableCredentialListener = onActionableCredentialCountChanged((value: number) => {
    actionableCredentialCount.value = value
  })
  initialBadgeTimer = window.setTimeout(() => {
    initialBadgeTimer = null
    void loadInitialBadgeCounts()
  }, 800)
  unreadCountPolling.start()
})

onBeforeUnmount(() => {
  window.removeEventListener("open-mobile-sidebar", openMobileSidebar)
  window.removeEventListener("storage", updateName)
  window.removeEventListener("pointerdown", handlePointerDown)
  stopUnreadCountListener?.()
  stopActionableCredentialListener?.()
  if (initialBadgeTimer !== null) {
    window.clearTimeout(initialBadgeTimer)
    initialBadgeTimer = null
  }
})

async function handleLogout() {
  if (logoutLoading.value) return
  logoutLoading.value = true
  try {
    await apiClient("/api/auth/logout", { method: "POST" })
  } catch {
    // apiClient already shows localized errors.
  } finally {
    clearAuthSession()
    window.location.href = "/"
  }
}
</script>

<template>
  <header class="hidden">
    <div class="flex w-full items-center justify-between px-4">
      <button class="flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg bg-primary/10 text-primary transition-colors hover:bg-primary/15" @click="mobileMenuOpen = true">
        <Menu class="h-5 w-5" />
      </button>

      <RouterLink to="/dashboard" class="flex items-center gap-3">
        <img :src="brandLogo" :alt="t.common.instituteName" class="h-8 w-8 rounded-lg object-contain" />
        <span class="text-[14px] font-semibold text-[#003A70]">{{ t.common.instituteName }}</span>
      </RouterLink>

      <button
        class="inline-flex h-10 items-center justify-center gap-1.5 rounded-full border border-border bg-white px-3 text-xs font-semibold text-slate-700 shadow-sm transition-colors hover:border-primary/30 hover:bg-primary/5 hover:text-primary"
        type="button"
        @click="changeLanguage(lang === 'zh' ? 'en' : 'zh')"
      >
        <Languages class="h-4 w-4" />
        <span>{{ t.sidebar.languageCompact }}</span>
      </button>
    </div>
  </header>

  <div v-if="mobileMenuOpen" class="app-viewport-height fixed inset-0 z-50 lg:hidden">
    <div class="absolute inset-0 bg-slate-950/35" @click="mobileMenuOpen = false" />
    <aside class="app-side-card app-safe-area-sidebar absolute left-0 top-0 flex h-full w-[280px] max-w-[82vw] max-h-none flex-col overflow-y-auto rounded-none border-r border-sidebar-border bg-sidebar shadow-2xl shadow-slate-950/20">
      <div class="flex h-20 items-center justify-between border-b border-white/10 px-5">
        <RouterLink to="/dashboard" class="flex min-w-0 items-center" @click="mobileMenuOpen = false">
          <img src="/gfi/gfi-logo-blue.svg" :alt="t.common.instituteName" class="h-auto w-[112px] object-contain brightness-0 invert" />
        </RouterLink>
        <button class="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full text-white/70 transition-colors hover:bg-white/10 hover:text-white" @click="mobileMenuOpen = false">
          <X class="h-5 w-5" />
        </button>
      </div>

      <nav class="flex-1 space-y-1 px-4 py-4 text-[13px] text-sidebar-foreground">
        <div class="px-4 pb-2 pt-1 text-sm font-semibold leading-5 text-[#dce6ff]">{{ t.sidebar.menu }}</div>
        <div
          v-for="(item, index) in navItems"
          :key="item.href"
        >
          <div
            v-if="item.group && item.group !== navItems[index - 1]?.group"
            class="px-4 pb-1 pt-4 text-sm font-semibold leading-5 text-[#dce6ff]"
          >
            {{ item.group }}
          </div>
          <RouterLink
            :to="item.href"
            :class="[
              'group/nav-item flex h-11 items-center justify-between rounded-lg px-4 transition-colors duration-200',
              isNavItemActive(item.href) ? 'bg-sidebar-accent font-semibold text-white' : 'text-white/75 hover:bg-white/10 hover:text-white',
            ]"
            @click="mobileMenuOpen = false"
            @pointerenter="preloadCandidateRoute(item.href)"
            @focus="preloadCandidateRoute(item.href)"
          >
            <span class="flex min-w-0 items-center gap-3">
              <component :is="navIconFor(item.href)" class="h-4 w-4 shrink-0 text-current" :stroke-width="1.5" />
              <span class="truncate">{{ item.label }}</span>
            </span>
            <span v-if="item.badge" class="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white text-[10px] font-bold leading-none text-[#002a66]">{{ item.badge }}</span>
          </RouterLink>
        </div>
      </nav>

      <div class="px-4 pb-5">
        <button
          class="mb-3 flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-full border border-white/25 bg-transparent px-4 text-sm font-semibold text-white transition-colors hover:border-white/50 hover:bg-white/10"
          type="button"
          @click="changeLanguage(lang === 'zh' ? 'en' : 'zh')"
        >
          <Languages class="h-4 w-4" />
          <span>{{ t.sidebar.languageToggle }}</span>
        </button>

        <button
          class="flex h-12 w-full items-center gap-4 rounded-lg px-4 text-left text-white transition-colors hover:bg-white/10"
          :class="menuOpen ? 'bg-white/10' : ''"
          type="button"
          @pointerdown.stop
          @click="menuOpen = !menuOpen"
        >
          <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white text-sm font-bold text-[#002a66]">
            {{ userName.charAt(0).toUpperCase() }}
          </span>
          <span class="min-w-0 flex-1 truncate text-sm font-medium text-white">{{ userName }}</span>
          <ChevronUp class="h-4 w-4 shrink-0 text-white/70 transition-transform" :class="menuOpen ? '' : 'rotate-180'" :stroke-width="1.5" />
        </button>
      </div>
    </aside>
  </div>

  <aside
    :class="[
      'app-side-card app-viewport-height app-safe-area-sidebar fixed left-0 top-0 z-30 hidden overflow-y-auto border-r border-sidebar-border bg-sidebar transition-[width] duration-300 ease-out lg:flex lg:flex-col',
      isSidebarCollapsed ? 'w-14' : 'w-[280px]',
    ]"
  >
    <RouterLink
      to="/dashboard"
      :class="[
        'flex items-center border-b border-white/10 transition-all duration-300',
        isSidebarCollapsed ? 'h-14' : 'h-20',
        isSidebarCollapsed ? 'justify-center px-0' : 'px-8',
      ]"
      :title="isSidebarCollapsed ? t.common.instituteName : undefined"
    >
      <span v-if="isSidebarCollapsed" class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white">
        <img :src="brandLogo" :alt="t.common.instituteName" class="h-7 w-7 rounded-md object-contain" />
      </span>
      <img v-else src="/gfi/gfi-logo-blue.svg" :alt="t.common.instituteName" class="h-auto w-[112px] object-contain brightness-0 invert" />
    </RouterLink>

    <nav :class="['flex-1 space-y-1 text-[13px] text-sidebar-foreground', isSidebarCollapsed ? 'px-0 py-0' : 'px-4 py-3']">
      <div v-if="!isSidebarCollapsed" class="px-4 pb-2 text-sm font-semibold leading-5 text-[#dce6ff]">{{ t.sidebar.menu }}</div>
      <div
        v-for="(item, index) in navItems"
        :key="item.href"
      >
        <div
          v-if="!isSidebarCollapsed && item.group && item.group !== navItems[index - 1]?.group"
          class="px-4 pb-1 pt-4 text-sm font-semibold leading-5 text-[#dce6ff]"
        >
          {{ item.group }}
        </div>
        <RouterLink
          :to="item.href"
          :title="isSidebarCollapsed ? item.label : undefined"
          :class="[
            'group/nav-item relative flex h-9 items-center rounded-lg transition-colors duration-200',
            isSidebarCollapsed ? 'mx-auto w-9 justify-center px-0' : 'justify-between px-4',
            isNavItemActive(item.href) ? 'bg-sidebar-accent font-semibold text-white' : 'text-white/75 hover:bg-white/10 hover:text-white',
          ]"
          @pointerenter="preloadCandidateRoute(item.href)"
          @focus="preloadCandidateRoute(item.href)"
        >
          <span :class="['flex min-w-0 items-center', isSidebarCollapsed ? 'justify-center' : 'gap-3']">
            <component :is="navIconFor(item.href)" class="h-4 w-4 shrink-0 text-current" :stroke-width="1.5" />
            <span v-if="!isSidebarCollapsed" class="truncate">{{ item.label }}</span>
          </span>
          <span v-if="item.badge && !isSidebarCollapsed" class="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white text-[10px] font-bold leading-none text-[#002a66]">{{ item.badge }}</span>
          <span v-if="item.badge && isSidebarCollapsed" class="absolute right-0 top-0 inline-flex h-5 w-5 items-center justify-center rounded-full bg-white text-[10px] font-bold leading-none text-[#002a66]">{{ item.badge }}</span>
        </RouterLink>
      </div>
    </nav>

    <div :class="[isSidebarCollapsed ? 'px-0' : 'px-5', 'pb-6']">
      <button
        :class="[
          'mb-3 flex h-9 w-full cursor-pointer items-center justify-center gap-2 border border-white/25 bg-transparent text-sm font-semibold text-white transition-colors hover:border-white/50 hover:bg-white/10',
          isSidebarCollapsed ? 'mx-auto w-9 rounded-full px-0' : 'rounded-full px-4',
        ]"
        type="button"
        @click="changeLanguage(lang === 'zh' ? 'en' : 'zh')"
        :title="lang === 'zh' ? t.sidebar.englishTitle : t.sidebar.chineseTitle"
      >
        <Languages class="h-4 w-4" />
        <span>{{ t.sidebar.languageToggle }}</span>
      </button>

      <button
        :class="[
          'flex h-12 w-full items-center rounded-lg text-left text-white transition-colors hover:bg-white/10',
          isSidebarCollapsed ? 'mx-auto h-9 w-9 justify-center px-0' : 'gap-4 px-4',
          menuOpen ? 'bg-white/10' : '',
        ]"
        type="button"
        @pointerdown.stop
        @click="menuOpen = !menuOpen"
        :title="isSidebarCollapsed ? userName : undefined"
      >
        <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white text-sm font-bold text-[#002a66]">
          {{ userName.charAt(0).toUpperCase() }}
        </span>
        <span v-if="!isSidebarCollapsed" class="min-w-0 flex-1 truncate text-sm font-medium text-white">{{ userName }}</span>
        <ChevronUp v-if="!isSidebarCollapsed" class="h-4 w-4 shrink-0 text-white/70 transition-transform" :class="menuOpen ? '' : 'rotate-180'" :stroke-width="1.5" />
      </button>
    </div>
  </aside>

  <div ref="menuContainer" class="fixed bottom-5 left-5 z-50">
    <div v-if="menuOpen" class="mb-2 w-[240px] overflow-hidden rounded-lg border border-border bg-white shadow-lg shadow-slate-950/10 lg:mb-[60px]">
      <RouterLink
        to="/settings?tab=profile"
        class="flex h-[76px] cursor-pointer items-center gap-4 border-b border-border px-4 text-slate-900 transition-colors hover:bg-slate-50"
        @click="menuOpen = false"
      >
        <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#eeeeee] text-sm font-bold text-black">
          {{ userName.charAt(0).toUpperCase() }}
        </span>
        <span class="min-w-0 flex-1">
          <span class="block truncate text-sm font-semibold leading-5">{{ t.sidebar.profile }}</span>
          <span v-if="userEmail" class="mt-0.5 block truncate text-xs leading-4 text-slate-500">{{ userEmail }}</span>
        </span>
      </RouterLink>
      <RouterLink
        to="/settings?tab=account"
        class="group/menu-row flex h-12 cursor-pointer items-center px-2 text-sm text-slate-900"
        @click="menuOpen = false"
      >
        <span class="flex h-8 w-full items-center gap-3 rounded-lg px-3 transition-colors group-hover/menu-row:bg-primary group-hover/menu-row:text-white">
          <span class="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-slate-100 text-slate-500 transition-colors group-hover/menu-row:bg-white/20 group-hover/menu-row:text-white">
            <Settings class="h-5 w-5" :stroke-width="2.25" />
          </span>
          <span>{{ t.sidebar.settings }}</span>
        </span>
      </RouterLink>
      <button class="group/menu-row flex h-12 w-full cursor-pointer items-center border-t border-border px-2 text-left text-sm text-slate-900 disabled:cursor-not-allowed disabled:opacity-70" :disabled="logoutLoading" @click="handleLogout">
        <span class="flex h-8 w-full items-center gap-3 rounded-lg px-3 transition-colors group-hover/menu-row:bg-primary group-hover/menu-row:text-white">
          <span class="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-slate-100 text-slate-500 transition-colors group-hover/menu-row:bg-white/20 group-hover/menu-row:text-white">
            <Loader2 v-if="logoutLoading" class="h-5 w-5 animate-spin" :stroke-width="2.25" />
            <LogOut v-else class="h-5 w-5" :stroke-width="2.25" />
          </span>
          <span>{{ t.sidebar.logout }}</span>
        </span>
      </button>
    </div>

    <button class="hidden h-12 w-12 cursor-pointer items-center justify-center rounded-full bg-primary text-lg font-black text-white shadow-lg shadow-primary/25 transition-transform hover:scale-105" @click="menuOpen = !menuOpen">
      {{ userName.charAt(0).toUpperCase() }}
    </button>
  </div>
</template>
