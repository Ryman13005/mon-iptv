import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
} from '@angular/core';
import {
    ImportProgressComponent,
    ImportProgressView,
} from '@iptvnator/ui/components';
import { WorkspaceShellXtreamImportService } from '../../services/workspace-shell-xtream-import.service';

@Component({
    selector: 'app-workspace-shell-import-overlay',
    imports: [ImportProgressComponent],
    templateUrl: './workspace-shell-import-overlay.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkspaceShellImportOverlayComponent {
    protected readonly xtreamImport = inject(WorkspaceShellXtreamImportService);
    protected readonly progressView = computed<ImportProgressView>(() => ({
        title: this.xtreamImport.xtreamImportTitleLabel(),
        // The badge would repeat the title while the saved catalog is read.
        source:
            this.xtreamImport.xtreamImportSourceLabel() ===
            this.xtreamImport.xtreamImportTitleLabel()
                ? ''
                : this.xtreamImport.xtreamImportSourceLabel(),
        tone: this.xtreamImport.xtreamImportPhaseTone(),
        phase: this.xtreamImport.xtreamImportPhaseLabel(),
        detail: this.xtreamImport.xtreamImportDetailLabel(),
        current: this.xtreamImport.xtreamActiveImportCount(),
        total: this.xtreamImport.xtreamActiveItemsToImport(),
        progress: this.xtreamImport.xtreamImportProgressLabel(),
        canCancel: this.xtreamImport.canCancelXtreamImport(),
        cancelling: this.xtreamImport.isCancellingXtreamImport(),
        cancelLabelKey:
            this.xtreamImport.xtreamImportPhase() === 'loading-cached'
                ? 'CANCEL'
                : undefined,
    }));

    onCancel(): void {
        this.xtreamImport.cancelXtreamImport();
    }
}
