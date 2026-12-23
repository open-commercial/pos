import { Component, effect, ElementRef, inject, QueryList, signal, TemplateRef, ViewChild, ViewChildren, AfterViewInit, ChangeDetectionStrategy } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatListModule } from '@angular/material/list';
import { NotificationService } from 'src/app/services/notification.service';
import { SearchCustomerDialogComponent } from '../search-customer-dialog/search-customer-dialog.component';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { DecimalPipe } from '@angular/common';
import { OrderService } from '../../services/order.service';
import { CustomerAccountService } from '../../services/customer-account.service';
import { BranchService } from '../../services/branch.service';
import { LocalStorageKeys, LocalStorageUtil } from '../../utils/local-storage-util';
import { CuentaCorrienteCliente } from '../../models/cuenta-corriente-cliente.model';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { RenglonPedido } from '../../models/renglon-pedido.model';
import { NuevoPedido } from '../../models/nuevo-pedido.model';
import { FocusNavigationService } from '../../services/focus-navigation.service';
import { TipoDeEnvio } from '../../models/tipo-de-envio';
import { ProductService } from '../../services/product.service';
import { catchError, EMPTY, finalize, switchMap } from 'rxjs';

@Component({
  selector: 'app-checkout',
  templateUrl: './checkout.component.html',
  styleUrls: ['./checkout.component.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    MatIconModule,
    MatButtonModule,
    MatToolbarModule,
    MatTooltipModule,
    MatListModule,
    MatProgressSpinnerModule,
    MatDialogModule,
    DecimalPipe
  ]
})
export class CheckoutComponent implements AfterViewInit {

  notificationService = inject(NotificationService);
  orderService = inject(OrderService);
  productService = inject(ProductService);
  customerAccountService = inject(CustomerAccountService);
  branchService = inject(BranchService);
  focusNavigationService = inject(FocusNavigationService);
  storageService = inject(LocalStorageUtil);
  readonly dialog = inject(MatDialog);
  $customerName = signal('');
  $customerError = signal(false);
  $orderLines = signal<RenglonPedido[]>([]);
  readonly $stockErrors = this.orderService.$stockErrors;
  $loading = signal(false);
  private pendingRemoveFocus = false;
  private confirmationDialogOpen = false;
  @ViewChild('orderConfirmation') orderConfirmation!: TemplateRef<unknown>;
  @ViewChildren('checkoutRow', { read: ElementRef }) checkoutRows!: QueryList<ElementRef<HTMLElement>>;
  @ViewChild('checkoutBtn', { read: ElementRef }) checkoutBtn!: ElementRef<HTMLButtonElement>;

  constructor() {
    effect(() => {
      const renglones = this.orderService.$newOrder().renglones ?? [];
      this.$stockErrors.set(new Map());
      if (renglones.length === 0) {
        this.$orderLines.set([]);
        this.$loading.set(false);
        this.orderService.$refreshingCheckoutItem.set(false);
        return;
      }
      this.$loading.set(true);
      this.orderService.calculateOrderLines(renglones).pipe(
        finalize(() => this.orderService.$refreshingCheckoutItem.set(false))
      ).subscribe({
        next: (lines) => { this.$orderLines.set(lines); this.$loading.set(false); },
        error: () => { this.$orderLines.set([]); this.$loading.set(false); }
      });
    });

    effect(() => {
      if (this.focusNavigationService.$checkoutRowFocusRequest() > 0) {
        setTimeout(() => this.focusCheckoutRow(0), 0);
      }
    });

    this.loadDefaultCustomer();
  }

  ngAfterViewInit() {
    this.checkoutRows.changes.subscribe(() => {
      if (!this.pendingRemoveFocus || this.$loading() || this.orderService.$updatingOrder()) {
        return;
      }
      this.pendingRemoveFocus = false;
      const rows = this.checkoutRows.toArray();
      if (rows.length > 0) {
        setTimeout(() => this.focusCheckoutRow(0), 0);
      } else {
        this.focusNavigationService.requestQtyInputFocus();
      }
    });
  }

  focusCheckoutRow(index: number) {
    const rows = this.checkoutRows?.toArray() ?? [];
    if (rows.length === 0) {
      this.focusNavigationService.requestSearchInputFocus();
      return;
    }
    rows[Math.min(index, rows.length - 1)]?.nativeElement.focus();
  }

  onCheckoutRowKeyDown(event: KeyboardEvent, index: number) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const rows = this.checkoutRows.toArray();
      const target = event.key === 'ArrowDown' ? rows[index + 1] : rows[index - 1];
      target?.nativeElement.focus();
    } else if (event.key === 'Tab' && !event.shiftKey) {
      event.preventDefault();
      if (this.checkoutBtn.nativeElement.disabled) {
        this.focusNavigationService.requestSearchInputFocus();
      } else {
        this.checkoutBtn.nativeElement.focus();
      }
    } else if (event.key === 'Tab' && event.shiftKey) {
      event.preventDefault();
      this.focusNavigationService.requestQtyInputFocus();
    }
  }

  onCheckoutBtnKeyDown(event: KeyboardEvent) {
    if (event.key === 'Tab') {
      event.preventDefault();
      if (!event.shiftKey) {
        this.focusNavigationService.requestSearchInputFocus();
      } else if (this.checkoutRows.length > 0) {
        this.focusCheckoutRow(0);
      } else {
        this.focusNavigationService.requestQtyInputFocus();
      }
    }
  }

  loadDefaultCustomer() {
    const storedCustomerAccount = this.storageService.getItem(LocalStorageKeys.CUSTOMER_ACCOUNT) as CuentaCorrienteCliente | null;

    if (storedCustomerAccount?.cliente?.nombreFiscal) {
      this.$customerError.set(false);
      this.$customerName.set(storedCustomerAccount.cliente.nombreFiscal);
      return;
    }

    this.customerAccountService.getDefaultCustomerAccount().subscribe({
      next: (customerAccount) => {
        this.storageService.setItem(LocalStorageKeys.CUSTOMER_ACCOUNT, customerAccount);
        this.$customerError.set(false);
        this.$customerName.set(customerAccount.cliente?.nombreFiscal ?? '');
      },
      error: () => {
        this.$customerError.set(true);
      }
    });
  }

  total(): number {
    return this.$orderLines().reduce((sum, item) => sum + item.importe, 0);
  }

  getMinimumQuantity(item: RenglonPedido) {
    return Math.max(
      item.cantMinima ?? 0,
      this.orderService.productMetadata().get(item.idProductoItem)?.cantMinima ?? 0
    );
  }

  isOffer(item: RenglonPedido) {
    return item.oferta || this.orderService.productMetadata().get(item.idProductoItem)?.oferta === true;
  }

  getDiscountPercentage(item: RenglonPedido) {
    const metadata = this.orderService.productMetadata().get(item.idProductoItem);
    const discount = this.isOffer(item)
      ? metadata?.porcentajeBonificacionOferta ?? item.bonificacionPorcentaje
      : metadata?.porcentajeBonificacionPrecio ?? item.bonificacionPorcentaje;
    return Number(discount);
  }

  removeItem(item: RenglonPedido) {
    this.pendingRemoveFocus = true;
    const renglones = (this.orderService.$newOrder().renglones ?? [])
      .filter(r => r.idProductoItem !== item.idProductoItem);
    this.orderService.setOrderLines(renglones);
    this.notificationService.openSnackBar(`❌ Se quitó "${item.descripcionItem}" de la lista`, '', 3000);
  }

  adjustItemToAvailableStock(item: RenglonPedido) {
    const stockError = this.$stockErrors().get(item.idProductoItem);
    if (!stockError) return;

    this.pendingRemoveFocus = true;
    const quantity = Math.max(0, Math.min(item.cantidad, stockError.cantidadDisponible));
    const lines = (this.orderService.$newOrder().renglones ?? [])
      .map(line => line.idProductoItem === item.idProductoItem ? { ...line, cantidad: quantity } : line)
      .filter(line => line.cantidad > 0);
    this.$loading.set(true);
    this.orderService.$refreshingCheckoutItem.set(true);
    this.orderService.setOrderLines(lines);
  }

  sendOrder() {
    if (this.$orderLines().length === 0 || this.$loading() || this.orderService.$updatingOrder() || this.confirmationDialogOpen) {
      return;
    }

    const storedCustomerAccount = this.storageService.getItem(LocalStorageKeys.CUSTOMER_ACCOUNT) as CuentaCorrienteCliente | null;
    const currentOrder = this.orderService.$newOrder();
    const selectedSucursal = this.branchService.$selectedSucursal();
    const idCliente = storedCustomerAccount?.cliente?.idCliente;

    if (!selectedSucursal || !idCliente) {
      this.notificationService.openSnackBar('❌ No se pudo obtener la sucursal o el cliente del pedido', '', 5000);
      return;
    }

    const nuevoPedido: NuevoPedido = {
      idSucursal: selectedSucursal.idSucursal,
      observaciones: currentOrder.observaciones ?? '',
      idCliente,
      tipoDeEnvio: currentOrder.tipoDeEnvio ?? TipoDeEnvio.RETIRO_EN_SUCURSAL,
      renglones: currentOrder.renglones ?? [],
      recargoPorcentaje: currentOrder.recargoPorcentaje ?? 0,
      descuentoPorcentaje: currentOrder.descuentoPorcentaje ?? 0
    };

    this.confirmationDialogOpen = true;
    const dialogRef = this.dialog.open<unknown, {
      customerName: string;
      branchName: string;
      total: number;
    }, boolean>(
      this.orderConfirmation,
      {
        width: '640px',
        maxWidth: 'calc(100vw - 32px)',
        autoFocus: '.confirm-order-button',
        ariaLabel: 'Confirmación del pedido',
        data: {
          customerName: this.$customerName(),
          branchName: selectedSucursal.nombre,
          total: this.total()
        }
      }
    );
    dialogRef.afterClosed().subscribe(confirmed => {
      this.confirmationDialogOpen = false;
      if (confirmed === true) {
        this.saveOrder(nuevoPedido);
      }
    });
  }

  private saveOrder(nuevoPedido: NuevoPedido) {
    this.$stockErrors.set(new Map());
    this.orderService.setUpdatingOrder(true);
    this.productService.checkStockAvailability({
      idSucursal: nuevoPedido.idSucursal,
      idProducto: nuevoPedido.renglones.map(line => line.idProductoItem),
      cantidad: nuevoPedido.renglones.map(line => line.cantidad)
    }).pipe(
      catchError(() => {
        this.notificationService.openSnackBar('❌ No se pudo verificar el stock. Intente nuevamente', '', 5000);
        return EMPTY;
      }),
      switchMap(outOfStockItems => {
        const branchStockErrors = outOfStockItems.filter(item => item.idSucursal === nuevoPedido.idSucursal);
        if (branchStockErrors.length > 0) {
          this.$stockErrors.set(new Map(branchStockErrors.map(item => [item.idProducto, item])));
          this.notificationService.openSnackBar('❌ Uno o mas productos no tienen stock disponible. Verifique la lista de productos', '', 5000);
          return EMPTY;
        }
        return this.orderService.saveOrder(nuevoPedido);
      }),
      finalize(() => this.orderService.setUpdatingOrder(false))
    ).subscribe({
      next: () => {
        this.orderService.setOrderLines([]);
      },
      error: () => {
        this.notificationService.openSnackBar('❌ No se pudo guardar el pedido. Intente nuevamente', '', 5000);
      }
    });
  }

  openSearchCustomerDialog() {
    const dialogRef = this.dialog.open(SearchCustomerDialogComponent, {
      restoreFocus: false,
      width: '640px',
      maxWidth: 'calc(100vw - 32px)'
    });
    dialogRef.afterClosed().subscribe((result) => {
      if (result) {
        this.$customerName.set(result);
        this.notificationService.openSnackBar("✅ Cliente seleccionado: " + result, '', 5000);
      }
    });
  }
}
