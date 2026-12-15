<template>
  <RouterView />
  <Toaster rich-colors position="top-center" :toast-options="{ classes: { title: 'whitespace-pre-wrap break-words', description: 'whitespace-pre-wrap break-words' } }" />
</template>
