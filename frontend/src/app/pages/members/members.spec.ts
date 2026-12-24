import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import { SimpleChange } from '@angular/core';

import { Members } from './members';
import { MemberService } from '../../services/member';
import { MembershipPlanService } from '../../services/membership-plan';
import { PaymentService } from '../../services/payment';
import { DashboardService } from '../../services/dashboard';

describe('Members', () => {
  let component: Members;
  let fixture: ComponentFixture<Members>;
  let memberService: {
    getMembers: ReturnType<typeof vi.fn>;
    addMember: ReturnType<typeof vi.fn>;
    updateMember: ReturnType<typeof vi.fn>;
    generateMemberQR: ReturnType<typeof vi.fn>;
    previewMemberImport: ReturnType<typeof vi.fn>;
    downloadMemberImportTemplate: ReturnType<typeof vi.fn>;
    confirmMemberImport: ReturnType<typeof vi.fn>;
    getMemberImportHistory: ReturnType<typeof vi.fn>;
    getMemberImportBatch: ReturnType<typeof vi.fn>;
    downloadMemberImportReport: ReturnType<typeof vi.fn>;
    getFaceStatus: ReturnType<typeof vi.fn>;
    getPTFaceStatus: ReturnType<typeof vi.fn>;
    getFaceStatuses: ReturnType<typeof vi.fn>;
    getPTFaceStatuses: ReturnType<typeof vi.fn>;
    deleteMember: ReturnType<typeof vi.fn>;
  };
  let planService: {
    getPlans: ReturnType<typeof vi.fn>;
    assignMembership: ReturnType<typeof vi.fn>;
    getMemberMemberships: ReturnType<typeof vi.fn>;
  };
  let paymentService: {
    getMemberPayments: ReturnType<typeof vi.fn>;
  };
  let dashboardRequestRefresh: ReturnType<typeof vi.fn>;

  const member = {
    _id: 'member-123-b3d3bc',
    fullName: 'Test Member',
    phone: '1234567890',
    status: 'Active'
  };

  beforeEach(async () => {
    memberService = {
      getMembers: vi.fn().mockReturnValue(of({
        members: [],
        pagination: { totalMembers: 0, totalPages: 0 }
      })),
      addMember: vi.fn(),
      updateMember: vi.fn(),
      generateMemberQR: vi.fn(),
      previewMemberImport: vi.fn(),
      downloadMemberImportTemplate: vi.fn(),
      confirmMemberImport: vi.fn(),
      getMemberImportHistory: vi.fn(),
      getMemberImportBatch: vi.fn(),
      downloadMemberImportReport: vi.fn(),
      getFaceStatus: vi.fn().mockReturnValue(of({ success: true, status: 'NotRegistered' })),
      getPTFaceStatus: vi.fn().mockReturnValue(of({ success: true, status: 'NotRegistered' })),
      getFaceStatuses: vi.fn().mockReturnValue(of({ success: true, statuses: {} })),
      getPTFaceStatuses: vi.fn().mockReturnValue(of({ success: true, statuses: {} })),
      deleteMember: vi.fn().mockReturnValue(of({ message: 'Deleted' }))
    };
    planService = {
      getPlans: vi.fn().mockReturnValue(of({ plans: [] })),
      assignMembership: vi.fn(),
      getMemberMemberships: vi.fn()
    };
    paymentService = {
      getMemberPayments: vi.fn()
    };
    dashboardRequestRefresh = vi.fn();

    await TestBed.configureTestingModule({
      imports: [Members],
      providers: [
        { provide: MemberService, useValue: memberService },
        { provide: MembershipPlanService, useValue: planService },
        { provide: PaymentService, useValue: paymentService },
        { provide: DashboardService, useValue: { requestRefresh: dashboardRequestRefresh, refreshRequested$: of() } }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(Members);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('updates an Owner member, closes the form, and reloads the current member page', () => {
    const updatedMember = {
      ...member,
      fullName: 'Updated Member',
      phone: '9876543210',
      email: 'updated@example.com'
    };
    memberService.updateMember.mockReturnValue(of({
      success: true,
      message: 'Member updated successfully',
      member: updatedMember
    }));
    memberService.getMembers.mockReturnValue(of({
      members: [updatedMember],
      pagination: { totalMembers: 1, totalPages: 4 }
    }));

    component.search = 'test';
    component.status = 'Active';
    component.currentPage = 2;
    component.limit = 25;
    component.openEditForm(member);
    component.memberForm.fullName = updatedMember.fullName;
    component.memberForm.phone = updatedMember.phone;
    component.memberForm.email = updatedMember.email;
    fixture.detectChanges();

    component.saveMember();
    fixture.detectChanges();

    expect(memberService.updateMember).toHaveBeenCalledWith(member._id, expect.objectContaining({
      fullName: 'Updated Member',
      phone: '9876543210',
      email: 'updated@example.com'
    }));
    expect(component.showForm).toBe(false);
    expect(component.members).toEqual(expect.arrayContaining([
      expect.objectContaining({ _id: member._id, fullName: 'Updated Member' })
    ]));
    expect(component.search).toBe('test');
    expect(component.status).toBe('Active');
    expect(component.currentPage).toBe(2);
    expect(component.limit).toBe(25);
    expect(dashboardRequestRefresh).toHaveBeenCalledOnce();
  });

  it('allows PT profile edits without requiring PT plan creation fields', () => {
    const ptMember = {
      ...member,
      membership: {
        planName: 'Monthly Training',
        agreedTrainingFee: 5000,
        planStartDate: '2025-01-01',
        planExpiryDate: '2025-01-31',
        paymentStatus: 'Paid'
      }
    };
    memberService.updateMember.mockReturnValue(of({
      success: true,
      member: { ...ptMember, fullName: 'PT Updated Member' }
    }));
    memberService.getMembers.mockReturnValue(of({
      members: [{ ...ptMember, fullName: 'PT Updated Member' }],
      pagination: { totalMembers: 1, totalPages: 1 }
    }));
    fixture.componentRef.setInput('businessType', 'Personal Trainer');
    fixture.detectChanges();

    component.openEditForm(ptMember);
    component.memberForm.fullName = 'PT Updated Member';
    fixture.detectChanges();
    component.saveMember();
    fixture.detectChanges();

    expect(memberService.updateMember).toHaveBeenCalledWith(ptMember._id, expect.objectContaining({
      fullName: 'PT Updated Member'
    }));
    expect(planService.assignMembership).not.toHaveBeenCalled();
    expect(component.showForm).toBe(false);
  });

  it('keeps entered data and the edit form open when the update request fails', () => {
    memberService.updateMember.mockReturnValue(throwError(() => ({
      error: { message: 'Update rejected' }
    })));
    component.openEditForm(member);
    component.memberForm.fullName = 'Retained Edit';
    fixture.detectChanges();

    component.saveMember();
    fixture.detectChanges();

    expect(component.showForm).toBe(true);
    expect(component.memberForm.fullName).toBe('Retained Edit');
    expect(component.errorMessage).toBe('Update rejected');
    expect(fixture.nativeElement.querySelector('[role="alert"]')?.textContent).toContain('Update rejected');
  });

  it('keeps the form open for an unsuccessful API response and blocks duplicate submissions', () => {
    const response = new Subject<any>();
    memberService.updateMember.mockReturnValue(response);
    component.openEditForm(member);
    fixture.detectChanges();

    component.saveMember();
    component.saveMember();
    expect(memberService.updateMember).toHaveBeenCalledTimes(1);
    expect(component.saving).toBe(true);

    response.next({ success: false, message: 'Member could not be updated' });
    response.complete();
    fixture.detectChanges();

    expect(component.showForm).toBe(true);
    expect(component.saving).toBe(false);
    expect(component.errorMessage).toBe('Member could not be updated');
  });

  it('does not submit an invalid edit form', () => {
    component.openEditForm(member);
    component.memberForm.fullName = '';
    fixture.detectChanges();

    component.saveMember();
    fixture.detectChanges();

    expect(memberService.updateMember).not.toHaveBeenCalled();
    expect(component.showForm).toBe(true);
    expect(component.errorMessage).toContain('member name and phone');
  });

  it('loads membership history once and reuses a recent result', () => {
    const records = [{ _id: 'membership-1', planPrice: 100 }];
    planService.getMemberMemberships.mockReturnValue(of({
      success: true,
      memberships: records
    }));

    component.openMembershipHistory(member);
    expect(component.membershipHistory).toEqual(records);
    expect(component.historyLoading).toBe(false);

    component.closeMembershipHistory();
    component.openMembershipHistory(member);

    expect(planService.getMemberMemberships).toHaveBeenCalledTimes(1);
    expect(component.membershipHistory).toEqual(records);
  });

  it('shows the same six-character member ID format as Dashboard Recent Members', () => {
    component.members = [member];
    fixture.detectChanges();

    const table = fixture.nativeElement.querySelector('.table-responsive table') as HTMLTableElement;
    const headers = Array.from(table.querySelectorAll('thead th'))
      .map(header => header.textContent?.trim());
    const row = table.querySelector('tbody tr') as HTMLTableRowElement;

    expect(headers.indexOf('MEMBER ID')).toBe(headers.indexOf('MEMBER') + 1);
    expect(row.cells[2].textContent?.trim()).toBe('B3D3BC');
  });

  it('uses the responsive member layout and telephone action for both roles', () => {
    component.members = [member];
    fixture.detectChanges();

    const membersPage = fixture.nativeElement.querySelector('.members-page') as HTMLElement;
    const row = fixture.nativeElement.querySelector('.member-data-row') as HTMLTableRowElement;
    const ownerRenewalRequested = vi.fn();
    const openRenewal = vi.spyOn(component, 'openRenewal').mockImplementation(() => {});
    component.membershipRenewalRequested.subscribe(ownerRenewalRequested);
    expect(membersPage.classList.contains('responsive-members')).toBe(true);
    expect(membersPage.classList.contains('owner-members')).toBe(true);
    expect(row.querySelector('.member-actions-menu')).not.toBeNull();
    expect(row.querySelector('.member-actions-toggle')?.getAttribute('aria-expanded')).toBe('false');
    expect((row.querySelector('.member-phone-link') as HTMLAnchorElement).getAttribute('href'))
      .toBe('tel:1234567890');
    expect(row.querySelector('.financial-btn')).not.toBeNull();
    expect(row.querySelector('.member-card-renew')?.textContent?.trim()).toBe('Renew Plan');
    expect(row.querySelector('.member-actions-menu .renew-btn')).toBeNull();
    (row.querySelector('.member-card-renew') as HTMLButtonElement).click();
    expect(ownerRenewalRequested).toHaveBeenCalledWith(member);

    component.toggleMemberActions(member._id);
    expect(component.openMemberActionsId).toBe(member._id);
    component.closeMemberActions();
    expect(component.openMemberActionsId).toBe('');

    fixture.componentRef.setInput('businessType', 'Personal Trainer');
    fixture.detectChanges();

    expect(membersPage.classList.contains('responsive-members')).toBe(true);
    expect(membersPage.classList.contains('owner-members')).toBe(false);
    expect((row.querySelector('.member-phone-link') as HTMLAnchorElement).getAttribute('href'))
      .toBe('tel:1234567890');
    expect(row.querySelector('.financial-btn')).toBeNull();
    expect(row.querySelector('.member-card-renew')?.textContent?.trim()).toBe('Renew Plan');
    expect(row.querySelector('.member-actions-menu .renew-btn')).toBeNull();
    (row.querySelector('.member-card-renew') as HTMLButtonElement).click();
    expect(openRenewal).toHaveBeenCalledWith(member);
    expect(ownerRenewalRequested).toHaveBeenCalledTimes(1);
  });

  it('closes outside clicks and switches the open menu for both roles', () => {
    const secondMember = {
      ...member,
      _id: 'member-456-second',
      fullName: 'Second Member'
    };
    const openHistory = vi.spyOn(component, 'openMembershipHistory').mockImplementation(() => {});
    const confirmAction = vi.spyOn(window, 'confirm').mockReturnValue(false);

    for (const businessType of ['Gym', 'Personal Trainer']) {
      fixture.componentRef.setInput('businessType', businessType);
      component.members = [member, secondMember];
      fixture.detectChanges();

      let triggers = Array.from(
        fixture.nativeElement.querySelectorAll('.member-actions-toggle')
      ) as HTMLButtonElement[];

      triggers[0].click();
      expect(component.openMemberActionsId).toBe(member._id);

      triggers[0].click();
      expect(component.openMemberActionsId).toBe('');

      triggers[0].click();
      triggers[1].click();
      fixture.detectChanges();
      expect(component.openMemberActionsId).toBe(secondMember._id);

      const historyButton = fixture.nativeElement.querySelector(
        '.member-actions-menu.open .history-btn'
      ) as HTMLButtonElement;
      historyButton.click();
      fixture.detectChanges();
      expect(openHistory).toHaveBeenCalledWith(secondMember);
      expect(component.openMemberActionsId).toBe('');

      triggers = Array.from(
        fixture.nativeElement.querySelectorAll('.member-actions-toggle')
      ) as HTMLButtonElement[];

      triggers[1].click();
      fixture.detectChanges();
      const deleteButton = fixture.nativeElement.querySelector(
        '.member-actions-menu.open .delete-btn'
      ) as HTMLButtonElement;
      deleteButton.click();
      fixture.detectChanges();
      expect(confirmAction).toHaveBeenCalledTimes(1);
      expect(memberService.deleteMember).not.toHaveBeenCalled();
      expect(component.openMemberActionsId).toBe('');
      confirmAction.mockClear();

      triggers[0].click();
      fixture.nativeElement.querySelector('.page-header h1')
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(component.openMemberActionsId).toBe('');

      triggers[1].click();
      document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(component.openMemberActionsId).toBe('');

      triggers[0].click();
      window.dispatchEvent(new Event('scroll'));
      expect(component.openMemberActionsId).toBe('');
      openHistory.mockClear();
    }

    const documentClick = vi.spyOn(component, 'onDocumentClick');
    const windowScroll = vi.spyOn(component, 'onWindowScroll');
    fixture.destroy();
    document.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    window.dispatchEvent(new Event('scroll'));
    expect(documentClick).not.toHaveBeenCalled();
    expect(windowScroll).not.toHaveBeenCalled();
  });

  it('keeps the open action menu inside the viewport', () => {
    component.members = [member];
    fixture.detectChanges();

    let scheduledFrame: FrameRequestCallback = () => {};
    const requestFrame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
      scheduledFrame = callback;
      return 1;
    });
    const cancelFrame = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    const trigger = fixture.nativeElement.querySelector(
      '.member-actions-toggle'
    ) as HTMLButtonElement;
    const triggerLeft = window.innerWidth - 44;
    const triggerTop = window.innerHeight - 60;
    const triggerBounds = {
      left: triggerLeft,
      right: triggerLeft + 36,
      top: triggerTop,
      bottom: triggerTop + 36,
      width: 36,
      height: 36
    } as DOMRect;
    const menuBounds = { width: 230, height: 250 } as DOMRect;

    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(triggerBounds);
    trigger.click();
    fixture.detectChanges();

    const menu = fixture.nativeElement.querySelector(
      '.member-actions-menu.open .actions'
    ) as HTMLElement;
    vi.spyOn(menu, 'getBoundingClientRect').mockReturnValue(menuBounds);
    expect(requestFrame).toHaveBeenCalled();
    scheduledFrame(0);
    fixture.detectChanges();

    expect(component.memberActionsPosition?.left).toBeGreaterThanOrEqual(8);
    expect(component.memberActionsPosition!.left + menuBounds.width)
      .toBeLessThanOrEqual(window.innerWidth - 8);
    expect(component.memberActionsPosition?.top).toBeGreaterThanOrEqual(8);
    expect(component.memberActionsPosition!.top + menuBounds.height)
      .toBeLessThanOrEqual(window.innerHeight - 8);

    requestFrame.mockRestore();
    cancelFrame.mockRestore();
  });

  it('changes the server-side page size and resets pagination', () => {
    component.currentPage = 3;

    component.changeLimit(25);

    expect(component.currentPage).toBe(1);
    expect(component.limit).toBe(25);
    expect(memberService.getMembers).toHaveBeenLastCalledWith(
      '',
      '',
      1,
      25,
      undefined,
      undefined
    );

    component.changeLimit(999);

    expect(component.limit).toBe(25);
    expect(memberService.getMembers).toHaveBeenCalledTimes(2);
  });

  it('submits enquiry conversion through the backend flow without creating a duplicate member', () => {
    const request = {
      requestId: 'enquiry-1-attempt',
      enquiryId: 'enquiry-1',
      enquiry: {
        fullName: 'Asha',
        phone: '9876543210',
        email: 'asha@example.com',
        gender: 'Female',
        age: 31
      }
    };
    const submitted = vi.fn();
    component.conversionSubmitted.subscribe(submitted);
    component.registrationRequest = request;
    component.ngOnChanges({
      registrationRequest: new SimpleChange(null, request, true)
    });

    expect(component.memberForm.fullName).toBe('Asha');
    expect(component.memberForm.phone).toBe('9876543210');
    expect(component.memberForm.email).toBe('asha@example.com');
    expect(component.memberForm.gender).toBe('Female');
    expect(component.memberForm.age).toBe(31);
    expect(component.memberForm.dateOfBirth).toBe('');

    component.saveMember();

    expect(memberService.addMember).not.toHaveBeenCalled();
    expect(submitted).toHaveBeenCalledWith(expect.objectContaining({
      requestId: request.requestId,
      enquiryId: request.enquiryId,
      payload: expect.objectContaining({ dateOfBirth: null, email: 'asha@example.com' })
    }));
    expect(submitted.mock.calls[0][0].payload).not.toHaveProperty('age');
  });

  it('debounces member search input and sends the latest term', async () => {
    component.search = 'ali';
    component.onSearchInput();
    component.search = 'alice';
    component.onSearchInput();

    await new Promise(resolve => setTimeout(resolve, 350));

    expect(memberService.getMembers).toHaveBeenCalledTimes(2);
    expect(memberService.getMembers).toHaveBeenLastCalledWith(
      'alice',
      '',
      1,
      10,
      undefined,
      undefined
    );
  });

  it('cancels outdated member requests so stale responses cannot replace current results', () => {
    const staleResponse = new Subject<any>();
    memberService.getMembers.mockReturnValueOnce(staleResponse);

    component.search = 'older';
    component.loadMembers();
    component.search = 'newer';
    component.loadMembers();
    staleResponse.next({
      members: [{ _id: 'stale-member' }],
      pagination: { totalMembers: 1, totalPages: 1 }
    });

    expect(component.members).toEqual([]);
    expect(memberService.getMembers).toHaveBeenCalledTimes(3);
  });

  it('shows an empty state for members without membership history', () => {
    planService.getMemberMemberships.mockReturnValue(of({
      success: true,
      memberships: []
    }));

    component.openMembershipHistory(member);

    expect(component.historyLoading).toBe(false);
    expect(component.historyError).toBe('');
    expect(component.membershipHistory).toEqual([]);
  });

  it('resets membership history loading and exposes API errors', () => {
    planService.getMemberMemberships.mockReturnValue(
      throwError(() => ({ error: { message: 'History request failed' } }))
    );

    component.openMembershipHistory(member);

    expect(component.historyLoading).toBe(false);
    expect(component.historyError).toBe('History request failed');
  });

  it('loads financial endpoints in parallel and caches the result briefly', () => {
    const payments = [{ _id: 'payment-1', amount: 25 }];
    const memberships = [
      { planPrice: 100, paidAmount: 25 },
      { planPrice: 50, paidAmount: 50 }
    ];
    paymentService.getMemberPayments.mockReturnValue(of({ payments }));
    planService.getMemberMemberships.mockReturnValue(of({ memberships }));

    component.openFinancialDetails(member);

    expect(component.financialLoading).toBe(false);
    expect(component.memberPayments).toEqual(payments);
    expect(component.totalPlanAmount).toBe(150);
    expect(component.totalPaidAmount).toBe(75);
    expect(component.totalDueAmount).toBe(75);

    component.closeFinancialDetails();
    component.openFinancialDetails(member);

    expect(paymentService.getMemberPayments).toHaveBeenCalledTimes(1);
    expect(planService.getMemberMemberships).toHaveBeenCalledTimes(1);
  });

  it('shows zero financial totals when the member has no records', () => {
    paymentService.getMemberPayments.mockReturnValue(of({ payments: [] }));
    planService.getMemberMemberships.mockReturnValue(of({ memberships: [] }));

    component.openFinancialDetails(member);

    expect(component.financialLoading).toBe(false);
    expect(component.financialError).toBe('');
    expect(component.memberPayments).toEqual([]);
    expect(component.totalPlanAmount).toBe(0);
    expect(component.totalPaidAmount).toBe(0);
    expect(component.totalDueAmount).toBe(0);
  });

  it('resets financial loading and shows an error when an API fails', () => {
    paymentService.getMemberPayments.mockReturnValue(
      throwError(() => ({ error: { message: 'Payments request failed' } }))
    );
    planService.getMemberMemberships.mockReturnValue(of({ memberships: [] }));

    component.openFinancialDetails(member);

    expect(component.financialLoading).toBe(false);
    expect(component.financialError).toBe('Payments request failed');
  });

  it('closes the member form and refreshes summaries after a successful save', () => {
    memberService.addMember.mockReturnValue(of({
      success: true,
      message: 'Member added'
    }));
    component.openAddForm();
    component.memberForm.fullName = 'New Member';
    component.memberForm.phone = '1234567890';

    component.saveMember();

    expect(component.saving).toBe(false);
    expect(component.showForm).toBe(false);
    expect(component.successMessage).toBe('Member added');
    expect(memberService.addMember).toHaveBeenCalledTimes(1);
  });

  it('keeps the form open after membership assignment failure and retries without recreating the member', () => {
    memberService.addMember.mockReturnValue(of({
      success: true,
      member: { _id: 'created-member' }
    }));
    planService.assignMembership
      .mockReturnValueOnce(throwError(() => ({
        error: { message: 'Assignment unavailable' }
      })))
      .mockReturnValueOnce(of({ success: true }));

    component.openAddForm();
    component.memberForm.fullName = 'New Member';
    component.memberForm.phone = '1234567890';
    component.memberForm.planId = 'plan-123';
    component.memberForm.membershipStartDate = '2026-11-06';

    component.saveMember();

    expect(component.saving).toBe(false);
    expect(component.showForm).toBe(true);
    expect(component.memberForm.fullName).toBe('New Member');
    expect(component.errorMessage).toContain('Assignment unavailable');

    component.saveMember();

    expect(memberService.addMember).toHaveBeenCalledTimes(1);
    expect(planService.assignMembership).toHaveBeenCalledTimes(2);
    expect(component.showForm).toBe(false);
  });

  it('opens the bulk member import workflow and rejects unsupported files', () => {
    component.openMemberImport();
    expect(component.showImportModal).toBe(true);
    expect(component.importStep).toBe(1);

    component.selectImportFile(new File(['test'], 'members.txt', { type: 'text/plain' }));

    expect(component.importError).toContain('Unsupported file type');
  });

  it('rejects empty and oversized member import files', () => {
    component.selectImportFile(new File([], 'members.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    }));
    expect(component.importError).toBe('The selected file is empty.');

    const oversized = new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'members.csv', {
      type: 'text/csv'
    });
    component.selectImportFile(oversized);
    expect(component.importError).toBe('The file exceeds the 10 MB size limit.');
  });

  it('includes invalid and duplicate rows in the import confirmation payload', () => {
    memberService.confirmMemberImport.mockReturnValue(of({
      success: true,
      batch: {
        totalRows: 3,
        importedCount: 1,
        duplicateCount: 1,
        failedCount: 1
      }
    }));
    component.importFilename = 'members.xlsx';
    component.importPreview = {
      validRecords: 1,
      records: [
        { rowNumber: 2, status: 'VALID', fullName: 'Valid', phone: '9876543210' },
        { rowNumber: 3, status: 'DUPLICATE', fullName: 'Duplicate', phone: '9876543211', reason: 'Duplicate phone' },
        { rowNumber: 4, status: 'INVALID', fullName: '', phone: '123', reason: 'Member name is missing' }
      ]
    };

    component.confirmMemberImport();

    expect(memberService.confirmMemberImport).toHaveBeenCalledWith(
      expect.objectContaining({
        filename: 'members.xlsx',
        records: expect.arrayContaining([
          expect.objectContaining({ status: 'VALID' }),
          expect.objectContaining({ status: 'DUPLICATE' }),
          expect.objectContaining({ status: 'INVALID' })
        ])
      }),
      expect.any(String)
    );
  });

  it('generates and displays a QR image for the selected member', async () => {
    memberService.generateMemberQR.mockReturnValue(of({
      success: true,
      qrToken: 'opaque-random-member-token'
    }));

    component.generateQR(member);
    await vi.waitFor(() => {
      expect(component.qrLoading).toBe(false);
    });

    expect(memberService.generateMemberQR).toHaveBeenCalledWith(member._id);
    expect(component.showQRModal).toBe(true);
    expect(component.qrLoading).toBe(false);
    expect(component.qrImage).toMatch(/^data:image\/png;base64,/);
    expect(component.qrError).toBe('');
  });

  it('shows QR API errors and ends the loading state', () => {
    memberService.generateMemberQR.mockReturnValue(
      throwError(() => ({ error: { message: 'QR request failed' } }))
    );

    component.generateQR(member);

    expect(component.showQRModal).toBe(true);
    expect(component.qrLoading).toBe(false);
    expect(component.qrError).toBe('QR request failed');
  });
});
