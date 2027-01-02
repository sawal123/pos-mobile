import { createRouter, createWebHistory } from 'vue-router'
import { useBusinessStore } from '../stores/businessStore'
import { useCartStore } from '../stores/cartStore'
import { useCashierStore } from '../stores/cashierStore'
import { useCloudSessionStore } from '../stores/cloudSessionStore'
import { useShiftStore } from '../stores/shiftStore'
import { useSubscriptionStore } from '../stores/subscriptionStore'
import { useTransactionStore } from '../stores/transactionStore'
import { resolveSyncAccess } from '../composables/useSyncAccess'
import AppLayout from '../layouts/AppLayout.vue'
import BusinessSetupView from '../views/onboarding/BusinessSetupView.vue'
import PinSetupView from '../views/onboarding/PinSetupView.vue'
import SplashView from '../views/onboarding/SplashView.vue'
import WelcomeView from '../views/onboarding/WelcomeView.vue'
import PaymentSuccessView from '../views/payment/PaymentSuccessView.vue'
import PaymentView from '../views/payment/PaymentView.vue'
import PaymentMethodsView from '../views/payment/PaymentMethodsView.vue'
import PosView from '../views/pos/PosView.vue'
import CategoriesView from '../views/categories/CategoriesView.vue'
import UnitsView from '../views/units/UnitsView.vue'
import CustomerFormView from '../views/customers/CustomerFormView.vue'
import CustomersView from '../views/customers/CustomersView.vue'
import ExpenseFormView from '../views/expenses/ExpenseFormView.vue'
import ExpensesView from '../views/expenses/ExpensesView.vue'
import CashView from '../views/cash/CashView.vue'
import HomeView from '../views/home/HomeView.vue'
import ProductFormView from '../views/products/ProductFormView.vue'
import ProductsView from '../views/products/ProductsView.vue'
import ReportsView from '../views/reports/ReportsView.vue'
import CloseShiftView from '../views/shift/CloseShiftView.vue'
import OpenShiftView from '../views/shift/OpenShiftView.vue'
import ShiftView from '../views/shift/ShiftView.vue'
import SettingsView from '../views/settings/SettingsView.vue'
import BackupDataView from '../views/settings/BackupDataView.vue'
import CashierUsersView from '../views/settings/CashierUsersView.vue'
import PriceTiersView from '../views/settings/PriceTiersView.vue'
import SubscriptionView from '../views/subscription/SubscriptionView.vue'
import MySubscriptionView from '../views/subscription/MySubscriptionView.vue'
import PremiumCheckoutView from '../views/subscription/PremiumCheckoutView.vue'
import PremiumPaymentStatusView from '../views/subscription/PremiumPaymentStatusView.vue'
import StockView from '../views/stock/StockView.vue'
import CloudLoginView from '../views/settings/CloudLoginView.vue'
import SyncView from '../views/sync/SyncView.vue'
import ReceiptView from '../views/transactions/ReceiptView.vue'
import TransactionDetailView from '../views/transactions/TransactionDetailView.vue'
import TransactionsView from '../views/transactions/TransactionsView.vue'
import LaundryOrdersView from '../views/laundry/LaundryOrdersView.vue'
import LaundryOrderCreateView from '../views/laundry/LaundryOrderCreateView.vue'
import LaundryOrderDetailView from '../views/laundry/LaundryOrderDetailView.vue'
import PromosView from '../views/promos/PromosView.vue'

export function resolveStartupRoute({ businessStore, cashierStore, shiftStore, cloudStore }) {
  const isCashier = cloudStore?.role === 'cashier' || cloudStore?.isCashierContext === true
  if (isCashier && cloudStore?.isAuthenticated) {
    return { name: 'home' }
  }

  if (!businessStore.isSetup) {
    return { name: 'splash' }
  }

  // In cloud mode, PIN and Shift are synchronized from cloud database
  const isCloud = businessStore.mode === 'cloud' || cloudStore?.isOperationalCloudAccess
  if (isCloud) {
    if (!cashierStore?.activeCashier?.pinConfigured) {
      const pin = cloudStore?.selectedBusiness?.cashier_pin || '123456'
      cashierStore?.setPin?.(pin)
      cashierStore?.setPinConfigured?.(true)
    }
    if (!shiftStore?.isOpen && (cloudStore?.selectedBusiness?.shift_settings?.auto_open ?? true)) {
      shiftStore?.openShift?.(
        cloudStore?.selectedBusiness?.shift_settings?.default_opening_cash || 0,
        { fromCloud: true },
      )
    }
    return { name: 'home' }
  }

  if (!cashierStore.activeCashier?.pinConfigured) {
    return { name: 'pin-setup' }
  }

  if (!shiftStore.isOpen) {
    return { name: 'open-shift' }
  }

  return { name: 'home' }
}

const routes = [
  {
    path: '/',
    name: 'root',
  },
  {
    path: '/splash',
    name: 'splash',
    component: SplashView,
  },
  {
    path: '/welcome',
    name: 'welcome',
    component: WelcomeView,
  },
  {
    path: '/setup/business',
    name: 'business-setup',
    component: BusinessSetupView,
  },
  {
    path: '/setup/pin',
    name: 'pin-setup',
    component: PinSetupView,
  },
  {
    path: '/setup/cloud',
    name: 'cloud-onboarding',
    component: CloudLoginView,
  },
  {
    path: '/',
    component: AppLayout,
    children: [
      {
        path: 'home',
        name: 'home',
        component: HomeView,
      },
      {
        path: 'shift/open',
        name: 'open-shift',
        component: OpenShiftView,
      },
      {
        path: 'shift',
        name: 'shift',
        component: ShiftView,
      },
      {
        path: 'shift/close',
        name: 'close-shift',
        component: CloseShiftView,
      },
      {
        path: 'pos',
        name: 'pos',
        component: PosView,
      },
      {
        path: 'products',
        name: 'products',
        component: ProductsView,
      },
      {
        path: 'stock',
        name: 'stock',
        component: StockView,
      },
      {
        path: 'products/create',
        name: 'product-create',
        component: ProductFormView,
      },
      {
        path: 'products/:id/edit',
        name: 'product-edit',
        component: ProductFormView,
      },
      {
        path: 'categories',
        name: 'categories',
        component: CategoriesView,
      },
      {
        path: 'units',
        name: 'units',
        component: UnitsView,
      },
      {
        path: 'payment-methods',
        name: 'payment-methods',
        component: PaymentMethodsView,
      },
      {
        path: 'promos',
        name: 'promos',
        component: PromosView,
      },
      {
        path: 'customers',
        name: 'customers',
        component: CustomersView,
      },
      {
        path: 'customers/create',
        name: 'customer-create',
        component: CustomerFormView,
      },
      {
        path: 'customers/:id/edit',
        name: 'customer-edit',
        component: CustomerFormView,
      },
      {
        path: 'expenses',
        name: 'expenses',
        component: ExpensesView,
      },
      {
        path: 'expenses/create',
        name: 'expense-create',
        component: ExpenseFormView,
      },
      {
        path: 'expenses/:id/edit',
        name: 'expense-edit',
        component: ExpenseFormView,
      },
      {
        path: 'cash',
        name: 'cash',
        component: CashView,
      },
      {
        path: 'payment',
        name: 'payment',
        component: PaymentView,
      },
      {
        path: 'payment/success',
        name: 'payment-success',
        component: PaymentSuccessView,
      },
      {
        path: 'transactions',
        name: 'transactions',
        component: TransactionsView,
      },
      {
        path: 'transactions/:id',
        name: 'transaction-detail',
        component: TransactionDetailView,
      },
      {
        path: 'transactions/:id/receipt',
        name: 'transaction-receipt',
        component: ReceiptView,
      },
      {
        path: 'reports',
        name: 'reports',
        component: ReportsView,
      },
      {
        path: 'settings',
        name: 'settings',
        component: SettingsView,
      },
      {
        path: 'settings/backup',
        name: 'backup-data',
        component: BackupDataView,
      },
      {
        path: 'settings/cashiers',
        name: 'cashier-users',
        component: CashierUsersView,
      },
      {
        path: 'settings/price-tiers',
        name: 'price-tiers',
        component: PriceTiersView,
      },
      {
        path: 'subscription',
        name: 'subscription',
        component: SubscriptionView,
      },
      {
        path: 'subscription/my',
        name: 'my-subscription',
        component: MySubscriptionView,
      },
      {
        path: 'cloud',
        name: 'cloud',
        component: CloudLoginView,
      },
      {
        path: 'sync',
        name: 'sync',
        component: SyncView,
      },
      {
        path: 'premium/checkout',
        name: 'premium-checkout',
        component: PremiumCheckoutView,
      },
      {
        path: 'premium/payment-status',
        name: 'premium-payment-status',
        component: PremiumPaymentStatusView,
      },
      {
        path: 'laundry/orders',
        name: 'laundry-orders',
        component: LaundryOrdersView,
      },
      {
        path: 'laundry/orders/create',
        name: 'laundry-order-create',
        component: LaundryOrderCreateView,
      },
      {
        path: 'laundry/orders/:id',
        name: 'laundry-order-detail',
        component: LaundryOrderDetailView,
      },
    ],
  },
]

const businessRequiredRoutes = new Set([
  'pin-setup',
  'home',
  'open-shift',
  'shift',
  'close-shift',
  'pos',
  'laundry-orders',
  'laundry-order-create',
  'laundry-order-detail',
  'products',
  'stock',
  'product-create',
  'product-edit',
  'categories',
  'units',
  'payment-methods',
  'customers',
  'customer-create',
  'customer-edit',
  'expenses',
  'expense-create',
  'expense-edit',
  'cash',
  'payment',
  'payment-success',
  'transactions',
  'transaction-detail',
  'transaction-receipt',
  'reports',
  'settings',
  'backup-data',
  'cashier-users',
  'price-tiers',
  'sync',
  'subscription',
  'my-subscription',
  'premium-checkout',
  'premium-payment-status',
])

const pinRequiredRoutes = new Set([
  'open-shift',
  'home',
  'shift',
  'close-shift',
  'pos',
  'laundry-orders',
  'laundry-order-create',
  'laundry-order-detail',
  'products',
  'stock',
  'product-create',
  'product-edit',
  'categories',
  'units',
  'payment-methods',
  'customers',
  'customer-create',
  'customer-edit',
  'expenses',
  'expense-create',
  'expense-edit',
  'cash',
  'payment',
  'payment-success',
  'transactions',
  'transaction-detail',
  'transaction-receipt',
  'reports',
  'settings',
  'backup-data',
  'cashier-users',
  'price-tiers',
  'sync',
  'subscription',
  'my-subscription',
  'premium-checkout',
  'premium-payment-status',
])

const shiftRequiredRoutes = new Set([
  'home',
  'shift',
  'close-shift',
  'pos',
  'laundry-orders',
  'laundry-order-create',
  'laundry-order-detail',
  'cash',
  'payment',
  'payment-success',
])

if (import.meta.env.DEV) {
  routes.push({
    path: '/dev/cloud-auth-preview',
    name: 'dev-cloud-auth-preview',
    component: () => import('@/views/dev/CloudAuthPreviewView.vue'),
  })
}

export function createAppRouter() {
  const router = createRouter({
    history: createWebHistory(import.meta.env.BASE_URL),
    routes,
  })

  router.beforeEach((to) => {
    const businessStore = useBusinessStore()
    const cashierStore = useCashierStore()
    const shiftStore = useShiftStore()
    const cartStore = useCartStore()
    const transactionStore = useTransactionStore()
    const cloudStore = useCloudSessionStore()

    const isCashier = cloudStore.role === 'cashier' || cloudStore.isCashierContext === true

    if (isCashier) {
      if (['subscription', 'my-subscription', 'premium-checkout', 'premium-payment-status', 'cashier-users', 'price-tiers'].includes(to.name)) {
        return { name: 'settings' }
      }
      if (['product-create', 'product-edit'].includes(to.name)) {
        return { name: 'products' }
      }
      if (['business-setup', 'welcome'].includes(to.name)) {
        return { name: 'home' }
      }
    }

    if (to.name === 'root') {
      return resolveStartupRoute({ businessStore, cashierStore, shiftStore, cloudStore })
    }

    if (!businessStore.isSetup && businessRequiredRoutes.has(to.name)) {
      if (isCashier) {
        return { name: 'home' }
      }
      return { name: 'business-setup' }
    }

    // In cloud mode, ensure PIN and Shift are ready from cloud database
    const isCloudMode = businessStore.mode === 'cloud' || cloudStore?.isOperationalCloudAccess
    if (isCloudMode) {
      if (!cashierStore.activeCashier?.pinConfigured) {
        const pin = cloudStore?.selectedBusiness?.cashier_pin || '123456'
        cashierStore.setPin(pin)
        cashierStore.setPinConfigured(true)
      }
      if (!shiftStore.isOpen && (cloudStore?.selectedBusiness?.shift_settings?.auto_open ?? true)) {
        shiftStore.openShift(
          cloudStore?.selectedBusiness?.shift_settings?.default_opening_cash || 0,
          { fromCloud: true },
        )
      }
    }

    if (!cashierStore.activeCashier?.pinConfigured && pinRequiredRoutes.has(to.name)) {
      return { name: 'pin-setup' }
    }

    if (!shiftStore.isOpen && shiftRequiredRoutes.has(to.name)) {
      return { name: 'open-shift' }
    }

    if (to.name === 'sync') {
      const subscriptionStore = useSubscriptionStore()
      const { isSyncLocked } = resolveSyncAccess({ cloudStore, subscriptionStore })
      if (isSyncLocked) {
        return { name: 'settings', query: { section: 'cloud' } }
      }
    }

    if (to.name === 'pos' && businessStore.normalizedType === 'Laundry') {
      return { name: 'laundry-orders' }
    }

    if (
      ['laundry-orders', 'laundry-order-create', 'laundry-order-detail'].includes(to.name) &&
      businessStore.normalizedType !== 'Laundry'
    ) {
      return { name: 'pos' }
    }

    if (to.name === 'payment' && !cartStore.items.length) {
      return { name: 'pos' }
    }

    if (to.name === 'payment-success' && !transactionStore.lastTransaction) {
      return { name: 'pos' }
    }

    return true
  })

  return router
}

const router = createAppRouter()

export default router
